/**
 * VoiceCampaignController — endpoints for the voice-campaign flow
 * (M3 of chat-first onboarding).
 *
 * Two endpoints, scoped to the founder's project:
 *
 *   POST /api/projects/:projectId/voice-campaigns/parse
 *     Body: { transcript: string }
 *     Returns: VoiceCampaignProposal (audience, sequence steps, oneShotInferred,
 *              confidence, reasoning)
 *
 *     Stage 3 of the pipeline. The browser uploads the audio to the
 *     existing /api/chat/transcribe endpoint, collects the streamed
 *     transcript, then POSTs the assembled text here. We hydrate the
 *     parser context with the project's existing audiences so Claude
 *     can prefer matchExisting over newCriteria, then forward to
 *     VoiceCampaignParserService.
 *
 * The /voice-campaigns "fire" endpoint (Stage 5 — creates Audience +
 * Sequence(one_shot) + steps + drafts) lands in m3.4.5. Splitting
 * the parse and fire steps lets the frontend render the confirmation
 * card from the parse response and let the founder edit before
 * committing to row creation.
 */

import {
  Body,
  Controller,
  ForbiddenException,
  Logger,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  VoiceCampaignParserService,
  type VoiceCampaignProposal,
  type ParseContext,
} from './voice-campaign-parser.service.js';

export class ParseVoiceCampaignDto {
  @IsString()
  @MinLength(3)
  @MaxLength(4000)
  transcript!: string;
}

@Controller('projects/:projectId/voice-campaigns')
export class VoiceCampaignController {
  private readonly logger = new Logger(VoiceCampaignController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly parser: VoiceCampaignParserService,
  ) {}

  @Post('parse')
  async parse(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() dto: ParseVoiceCampaignDto,
  ): Promise<{ data: VoiceCampaignProposal }> {
    // Ownership check — we read the project to confirm the founder
    // owns it before exposing its audiences to the parser. A 403 here
    // beats leaking audience metadata to a non-owner.
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, name: true, founderId: true },
    });
    if (!project || project.founderId !== founder.id) {
      throw new ForbiddenException({
        code: 'project_not_found',
        message: 'Project not found for founder.',
      });
    }

    // Hydrate context with this project's existing audiences. The
    // parser uses these to prefer matchExisting over newCriteria —
    // founders accumulate fewer one-off duplicates that way.
    const audiences = await this.prisma.audience.findMany({
      where: { projectId },
      select: { id: true, name: true, predicateJson: true },
    });
    const context: ParseContext = {
      projectId,
      projectName: project.name,
      existingAudiences: audiences.map((a) => ({
        id: a.id,
        name: a.name,
        // The DSL grammar is structured JSON; render a compact JSON string
        // for the LLM rather than translating to a custom DSL the parser
        // would have to learn. Newlines stripped to keep prompts compact.
        filterExpression: JSON.stringify(a.predicateJson),
      })),
    };

    const proposal = await this.parser.parse(dto.transcript, context);
    this.logger.log(
      {
        projectId,
        founderId: founder.id,
        confidence: proposal.confidence,
        oneShot: proposal.oneShotInferred,
      },
      'voice campaign parsed',
    );
    return { data: proposal };
  }
}
