/**
 * VoiceFineTuneController — founder uploads a corpus of past sent emails;
 * we analyze + persist a voice profile on the project's BrandProfile.
 *
 * Routes:
 *   POST /api/projects/:projectId/voice-fine-tune (multipart, CSV)
 *   GET  /api/projects/:projectId/voice-fine-tune
 *   DELETE /api/projects/:projectId/voice-fine-tune
 *
 * Plan gate: Scale + Enterprise only (Growing and below get 402).
 * CSV shape: header row with `subject,body` columns (case-insensitive),
 * 5-200 rows. Larger uploads are truncated to 50 most-recent rows.
 */

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Logger,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import type { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { PrismaService } from '../../database/prisma.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { ZodValidationPipe } from '../../common/zod/zod-validation.pipe.js';
import {
  VoiceFineTuneService,
  type CorpusSample,
  type VoiceFineTuneProfile,
} from './voice-fine-tune.service.js';

/** Maximum corpus we send to the LLM — picked to stay under ~200KB prompt. */
const MAX_CORPUS_ROWS = 50;
const MIN_CORPUS_ROWS = 5;

const UploadSchema = z.object({
  /**
   * Array of past sent emails. Frontend parses the CSV in-browser and
   * POSTs JSON — keeps the API simple (no multer dep) and lets us
   * surface CSV parse errors in the UI before hitting the server.
   */
  samples: z
    .array(
      z.object({
        subject: z.string().min(1).max(500),
        body: z.string().min(20).max(20_000),
      }),
    )
    .min(MIN_CORPUS_ROWS, `at least ${MIN_CORPUS_ROWS} emails required`)
    .max(MAX_CORPUS_ROWS * 4, 'too many emails — keep the corpus under 200'),
});
type UploadDto = z.infer<typeof UploadSchema>;

@Controller('projects/:projectId/voice-fine-tune')
export class VoiceFineTuneController {
  private readonly logger = new Logger(VoiceFineTuneController.name);

  constructor(
    private readonly voiceFineTune: VoiceFineTuneService,
    private readonly projects: ProjectsService,
    private readonly prisma: PrismaService,
  ) {}

  /** Returns the founder's voice profile for this project, or 404 if none. */
  @Get()
  async getVoiceFineTune(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ): Promise<{
    data: {
      profile: VoiceFineTuneProfile | null;
      sampleCount: number | null;
      analyzedAt: string | null;
    };
  }> {
    await this.projects.getOwned(founder.id, projectId);
    const bp = await this.prisma.brandProfile.findFirst({
      where: { projectId },
      select: { voiceFineTune: true, voiceSampleCount: true, voiceAnalyzedAt: true },
      orderBy: { createdAt: 'desc' },
    });
    return {
      data: {
        profile: (bp?.voiceFineTune as VoiceFineTuneProfile | null) ?? null,
        sampleCount: bp?.voiceSampleCount ?? null,
        analyzedAt: bp?.voiceAnalyzedAt?.toISOString() ?? null,
      },
    };
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  async upload(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body(new ZodValidationPipe(UploadSchema)) dto: UploadDto,
  ): Promise<{
    data: {
      profile: VoiceFineTuneProfile;
      sampleCount: number;
      analyzedAt: string;
    };
  }> {
    await this.projects.getOwned(founder.id, projectId);

    // Plan gate — Scale + Enterprise only. Growing tier promises A/B
    // optimisation; voice fine-tuning is a Scale-tier differentiator.
    const founderRow = await this.prisma.founder.findUniqueOrThrow({
      where: { id: founder.id },
      select: { plan: true },
    });
    if (founderRow.plan !== 'scale' && founderRow.plan !== 'enterprise') {
      throw new HttpException(
        {
          errors: [
            {
              code: 'plan_upgrade_required',
              message:
                'Voice fine-tuning is included on the Scale plan. Upgrade to fine-tune the AI on your past emails.',
            },
          ],
        },
        HttpStatus.PAYMENT_REQUIRED,
      );
    }

    // Truncate to the LLM-budget cap. Take the LAST N rows (the founder's
    // most-recent emails are typically the most representative of their
    // current voice; older corpus drifts from their style as they evolve).
    const samples: CorpusSample[] = dto.samples.slice(-MAX_CORPUS_ROWS);

    const profile = await this.voiceFineTune.analyzeCorpus(samples);

    // Persist to the most-recent BrandProfile row for this project. If
    // none exists yet, the founder hasn't run onboarding's brand capture
    // — surface a clean error rather than auto-creating an empty row.
    const bp = await this.prisma.brandProfile.findFirst({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    if (!bp) {
      throw new HttpException(
        {
          errors: [
            {
              code: 'no_brand_profile',
              message:
                'No brand profile yet — run onboarding step 2 first, then come back to fine-tune voice.',
            },
          ],
        },
        HttpStatus.PRECONDITION_FAILED,
      );
    }

    const analyzedAt = new Date();
    await this.prisma.brandProfile.update({
      where: { id: bp.id },
      data: {
        voiceFineTune: profile as unknown as Prisma.InputJsonValue,
        voiceSampleCount: samples.length,
        voiceAnalyzedAt: analyzedAt,
      },
    });
    this.logger.log(
      { projectId, founderId: founder.id, sampleCount: samples.length },
      'voice-fine-tune: profile persisted',
    );

    return {
      data: {
        profile,
        sampleCount: samples.length,
        analyzedAt: analyzedAt.toISOString(),
      },
    };
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  async clear(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ): Promise<void> {
    await this.projects.getOwned(founder.id, projectId);
    const bp = await this.prisma.brandProfile.findFirst({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    if (!bp) return;
    await this.prisma.brandProfile.update({
      where: { id: bp.id },
      data: {
        voiceFineTune: Prisma.JsonNull,
        voiceSampleCount: null,
        voiceAnalyzedAt: null,
      },
    });
  }
}
