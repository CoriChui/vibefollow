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
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Logger,
  Param,
  ParseUUIDPipe,
  Post,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { Prisma } from '@prisma/client';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  VoiceCampaignParserService,
  type VoiceCampaignProposal,
  type ParseContext,
} from './voice-campaign-parser.service.js';
import { VoiceCampaignEvaluator } from './voice-campaign-evaluator.service.js';

export class ParseVoiceCampaignDto {
  @IsString()
  @MinLength(3)
  @MaxLength(4000)
  transcript!: string;
}

class FireVoiceCampaignStepDto {
  @IsInt()
  @Min(1)
  @Max(3)
  stepNumber!: number;

  @IsInt()
  @Min(0)
  @Max(720)
  delayHours!: number;

  @IsString()
  @MinLength(1)
  @MaxLength(140)
  subject!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  body!: string;
}

class FireVoiceCampaignAudienceDto {
  @IsOptional()
  @IsUUID()
  audienceId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  audienceName?: string;
}

export class FireVoiceCampaignDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  sequenceName!: string;

  @ValidateNested()
  @Type(() => FireVoiceCampaignAudienceDto)
  audience!: FireVoiceCampaignAudienceDto;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(3)
  @ValidateNested({ each: true })
  @Type(() => FireVoiceCampaignStepDto)
  steps!: FireVoiceCampaignStepDto[];

  @IsBoolean()
  oneShot!: boolean;

  /**
   * Audit fields captured for REQ-101-style hallucination logging.
   * The full transcript + the parser's reasoning + the parser's
   * confidence get stored on Sequence.voiceMetadata. We re-take them
   * from the client (rather than re-parsing) so the audit reflects
   * exactly what the founder confirmed, not what a re-parse would
   * have produced.
   */
  @IsString()
  @MinLength(3)
  @MaxLength(4000)
  transcript!: string;

  @IsString()
  @MinLength(10)
  @MaxLength(600)
  reasoning!: string;

  @IsInt()
  @Min(0)
  @Max(100)
  confidencePercent!: number;
}

@Controller('projects/:projectId/voice-campaigns')
export class VoiceCampaignController {
  private readonly logger = new Logger(VoiceCampaignController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly parser: VoiceCampaignParserService,
    private readonly evaluator: VoiceCampaignEvaluator,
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

  /**
   * Fire endpoint — Stage 5 of the pipeline. Takes the (possibly
   * edited) proposal from the confirmation card and persists it as
   * a real Sequence with one_shot per the founder's toggle. Drafts
   * do NOT queue yet — the trigger-rule engine doesn't process
   * one_shot sequences (that wiring lands in m3.4.6). The sequence
   * exists as `status=draft` for now; the response makes that
   * explicit so the frontend can render an honest success card.
   *
   * Audience handling for v1:
   *   - audienceId required (matchExisting only)
   *   - Reject newCriteria with 422 — audience auto-creation from a
   *     freeform filter expression needs a DSL translator that isn't
   *     in scope for this commit. Founder can switch to an existing
   *     audience in the confirmation card or create one manually.
   */
  @Post()
  async fire(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() dto: FireVoiceCampaignDto,
  ): Promise<{
    data: {
      sequenceId: string;
      audienceId: string;
      status: 'created' | 'fired';
      draftsCreated: number;
      firstSendEarliest: string | null;
      note: string;
    };
  }> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, founderId: true },
    });
    if (!project || project.founderId !== founder.id) {
      throw new ForbiddenException({
        code: 'project_not_found',
        message: 'Project not found for founder.',
      });
    }

    // V1 constraint: only matchExisting is supported. newCriteria
    // (audience auto-creation from freeform filter) needs the DSL
    // translator wired up; out of scope for m3.4.5.
    if (!dto.audience.audienceId) {
      throw new UnprocessableEntityException({
        code: 'audience_required',
        message:
          'matchExisting audience required. Audience auto-creation from freeform criteria is not yet supported — pick an existing audience in the confirmation card.',
      });
    }

    const audience = await this.prisma.audience.findFirst({
      where: { id: dto.audience.audienceId, projectId },
      select: { id: true, name: true },
    });
    if (!audience) {
      throw new BadRequestException({
        code: 'audience_not_in_project',
        message: 'Audience not found in this project.',
      });
    }

    // Steps need contiguous positions starting at 1 and step 1 must
    // have delayHours=0. Enforce here rather than relying on the
    // class-validator decorators (the cross-field invariant is hard
    // to express with them).
    const sortedSteps = [...dto.steps].sort((a, b) => a.stepNumber - b.stepNumber);
    sortedSteps.forEach((step, idx) => {
      if (step.stepNumber !== idx + 1) {
        throw new BadRequestException({
          code: 'steps_not_contiguous',
          message: `Step numbers must be contiguous starting at 1. Found ${step.stepNumber} at index ${idx}.`,
        });
      }
    });
    if (sortedSteps[0]?.delayHours !== 0) {
      throw new BadRequestException({
        code: 'first_step_must_be_immediate',
        message: 'The first step must have delayHours=0.',
      });
    }

    // Create the rows in a single transaction so a half-persisted
    // campaign (sequence without steps, audit row without sequence)
    // is impossible.
    const voiceMetadata: Prisma.InputJsonValue = {
      transcript: dto.transcript,
      reasoning: dto.reasoning,
      confidence: dto.confidencePercent / 100,
      createdAt: new Date().toISOString(),
      audienceMatch: { id: audience.id, name: audience.name },
    };

    const created = await this.prisma.$transaction(async (tx) => {
      const sequence = await tx.sequence.create({
        data: {
          projectId,
          name: dto.sequenceName,
          status: 'draft',
          audienceId: audience.id,
          oneShot: dto.oneShot,
          voiceMetadata,
          // exitOnReply defaults to true per the schema — keep it.
        },
        select: { id: true },
      });

      await tx.sequenceStep.createMany({
        data: sortedSteps.map((step) => ({
          sequenceId: sequence.id,
          position: step.stepNumber,
          variantKey: 'A',
          templateId: null,
          delayHours: step.delayHours,
          subject: step.subject,
          bodyText: step.body,
          // Plain-text bodies need a minimum HTML wrapper for Postmark
          // to render correctly even when the founder's body is a few
          // sentences. Same wrapping the existing draft pipeline uses.
          bodyHtml: `<p>${step.body.replace(/\n+/g, '</p><p>')}</p>`,
        })),
      });

      return sequence;
    });

    this.logger.log(
      {
        projectId,
        founderId: founder.id,
        sequenceId: created.id,
        audienceId: audience.id,
        stepCount: sortedSteps.length,
        oneShot: dto.oneShot,
        confidence: dto.confidencePercent,
      },
      'voice campaign created',
    );

    // For one_shot sequences, immediately evaluate the audience and
    // queue drafts. The founder sees the campaign turn into pending
    // drafts within seconds rather than waiting for the hourly cron
    // tick. For recurring (oneShot=false) sequences, the standard
    // enrolment pipeline picks it up at the next tick.
    if (dto.oneShot) {
      try {
        const fireResult = await this.evaluator.fireNow(created.id);
        return {
          data: {
            sequenceId: created.id,
            audienceId: audience.id,
            status: 'fired',
            draftsCreated: fireResult.draftsCreated,
            firstSendEarliest: fireResult.firstSendEarliest.toISOString(),
            note:
              fireResult.draftsCreated === 0
                ? 'Sequence fired but no users matched the audience right now.'
                : `${fireResult.draftsCreated} drafts queued. First send at ${fireResult.firstSendEarliest.toISOString()} (3h review window — approve early to skip the wait).`,
          },
        };
      } catch (err) {
        // The sequence row exists but evaluation failed. Return a
        // useful response so the founder can retry from the Sequences
        // page rather than re-recording.
        this.logger.error(
          { err, sequenceId: created.id },
          'voice campaign evaluation failed; sequence persisted as draft',
        );
        return {
          data: {
            sequenceId: created.id,
            audienceId: audience.id,
            status: 'created',
            draftsCreated: 0,
            firstSendEarliest: null,
            note: 'Sequence saved as draft. Initial fire failed — retry from /sequences.',
          },
        };
      }
    }

    return {
      data: {
        sequenceId: created.id,
        audienceId: audience.id,
        status: 'created',
        draftsCreated: 0,
        firstSendEarliest: null,
        note: 'Recurring sequence saved as draft. The hourly trigger engine will start enrolling matching users on its next tick.',
      },
    };
  }
}
