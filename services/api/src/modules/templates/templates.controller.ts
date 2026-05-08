/**
 * TemplatesController — CRUD endpoints for email templates.
 *
 * All routes are JWT-protected via the global APP_GUARD.
 * Ownership is enforced by ProjectsService.getOwned (throws 404 on mismatches).
 *
 * Routes:
 *   GET  /api/projects/:projectId/templates
 *     — List templates with on-request compiled previews.
 *   GET  /api/projects/:projectId/templates/:templateId/preview
 *     — Compile and return { html, text } for a single template.
 *   POST /api/projects/:projectId/templates/regenerate
 *     — Idempotent re-generation: clears non-default templates, enqueues queue job.
 *   POST /api/projects/:projectId/templates/:templateId/default
 *     — Set the given template as the project default via TemplatesService.setDefault.
 *
 * Render path: each endpoint reads the persisted Composition from
 * Template.slotDefaults.composition and runs ComponentComposerService.render.
 * Older rows that haven't yet been backfilled fall through legacyToComposition
 * with a warn-log.
 */

import {
  Controller,
  Get,
  HttpCode,
  InternalServerErrorException,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import type { Template } from '@prisma/client';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { ProjectsService } from '../projects/projects.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { ComponentComposerService } from './components/mjml-composer.service.js';
import { legacyToComposition, vibeFromLegacy } from './components/legacy-to-composition.js';
import type { Composition } from './components/types.js';
import { QueueName } from '../../queues/queue-names.js';
import {
  TEMPLATE_PREGENERATE_JOB_NAME,
  type TemplatePregenerateJobPayload,
} from './template-pregenerate.processor.js';
import type { TemplateListItemDto } from './dto/template-list-item.dto.js';
import type { TemplatePreviewDto } from './dto/template-preview.dto.js';
import type { DesignTokens } from './vibe-translations.js';
import { TemplatesService } from './templates.service.js';

@Controller('projects/:projectId/templates')
export class TemplatesController {
  constructor(
    private readonly projectsService: ProjectsService,
    private readonly prisma: PrismaService,
    private readonly composer: ComponentComposerService,
    private readonly templatesService: TemplatesService,
    @InjectQueue(QueueName.TemplatePregenerate) private readonly pregenerateQueue: Queue,
  ) {}

  /**
   * GET /api/projects/:projectId/templates
   *
   * Returns all templates for the project with on-request compiled previews.
   * html and text are NEVER stored — compiled fresh per request.
   */
  @Get()
  async list(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ): Promise<{ data: TemplateListItemDto[] }> {
    await this.projectsService.getOwned(founder.id, projectId);

    const templates = await this.prisma.template.findMany({
      where: { projectId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });

    const items: TemplateListItemDto[] = templates.map((t) => ({
      id: t.id,
      name: t.name,
      isDefault: t.isDefault,
      brandSnapshot: t.brandSnapshot as Record<string, unknown>,
      slotDefaults: t.slotDefaults as Record<string, unknown>,
      latestVersion: this.renderTemplateSafe(t),
    }));

    return { data: items };
  }

  /**
   * GET /api/projects/:projectId/templates/:templateId/preview
   *
   * Compiles and returns { html, text } for a single template.
   */
  @Get(':templateId/preview')
  async preview(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('templateId', ParseUUIDPipe) templateId: string,
  ): Promise<{ data: TemplatePreviewDto }> {
    await this.projectsService.getOwned(founder.id, projectId);

    const template = await this.prisma.template.findFirst({
      where: { id: templateId, projectId },
    });
    if (!template) {
      throw new NotFoundException({ code: 'template_not_found', message: 'Template not found' });
    }

    return { data: this.renderTemplate(template) };
  }

  /**
   * POST /api/projects/:projectId/templates/regenerate
   *
   * Idempotent regeneration:
   *   1. Deletes templates for the project so the pre-generate job's
   *      (projectId, brandProfileId) idempotency guard doesn't no-op.
   *   2. Enqueues a Template-Pregenerate job with triggeredBy='manual_regen'.
   */
  @Post('regenerate')
  @HttpCode(202)
  async regenerate(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ): Promise<{ data: { jobId: string } }> {
    const project = await this.projectsService.getOwned(founder.id, projectId);

    await this.prisma.template.deleteMany({ where: { projectId } });

    const brandProfile = await this.prisma.brandProfile.findFirst({
      where: { projectId },
      orderBy: { capturedVersion: 'desc' },
      select: { id: true },
    });

    const payload: TemplatePregenerateJobPayload = {
      projectId,
      brandProfileId: brandProfile?.id ?? '',
      triggeredBy: 'manual_regen',
    };

    const job = await this.pregenerateQueue.add(TEMPLATE_PREGENERATE_JOB_NAME, payload, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: 100,
      removeOnFail: 100,
    });

    if (!job.id) {
      throw new InternalServerErrorException({
        code: 'queue_error',
        message: 'Failed to enqueue job',
      });
    }

    void project; // ownership check already performed above

    return { data: { jobId: job.id } };
  }

  /**
   * POST /api/projects/:projectId/templates/:templateId/default
   *
   * Atomically demotes the current default and promotes the given template.
   * Returns the updated TemplateListItem so the frontend can update state.
   */
  @Post(':templateId/default')
  @HttpCode(200)
  async setDefault(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('templateId', ParseUUIDPipe) templateId: string,
  ): Promise<{ data: TemplateListItemDto }> {
    await this.projectsService.getOwned(founder.id, projectId);
    await this.templatesService.setDefault(projectId, templateId, founder.id);

    const template = await this.prisma.template.findUnique({ where: { id: templateId } });
    if (!template) {
      throw new NotFoundException({ code: 'template_not_found', message: 'Template not found' });
    }

    const item: TemplateListItemDto = {
      id: template.id,
      name: template.name,
      isDefault: template.isDefault,
      brandSnapshot: template.brandSnapshot as Record<string, unknown>,
      slotDefaults: template.slotDefaults as Record<string, unknown>,
      latestVersion: this.renderTemplateSafe(template),
    };
    return { data: item };
  }

  // ── Render helpers ──────────────────────────────────────────────────────────

  private renderTemplate(template: Template): { html: string; text: string } {
    const tokens = template.brandSnapshot as unknown as DesignTokens;
    const composition = this.resolveComposition(template);
    return this.composer.render(composition, tokens);
  }

  /** Same as renderTemplate but returns an empty preview on compile failure
   *  rather than throwing — used by list() so one bad template doesn't 500
   *  the whole list response. */
  private renderTemplateSafe(template: Template): { html: string; text: string } {
    try {
      return this.renderTemplate(template);
    } catch {
      return { html: '', text: '' };
    }
  }

  private resolveComposition(template: Template): Composition {
    const slotDefaults = template.slotDefaults as Record<string, unknown> | null;
    const composition = (slotDefaults ?? {}).composition as Composition | undefined;
    if (composition && typeof composition === 'object') return composition;
    return legacyToComposition(slotDefaults ?? {}, vibeFromLegacy(template.name));
  }
}
