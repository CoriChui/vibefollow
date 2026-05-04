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
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { ProjectsService } from '../projects/projects.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { MjmlCompilerService } from './mjml-compiler.service.js';
import { QueueName } from '../../queues/queue-names.js';
import {
  TEMPLATE_PREGENERATE_JOB_NAME,
  type TemplatePregenerateJobPayload,
} from './template-pregenerate.processor.js';
import type { TemplateListItemDto } from './dto/template-list-item.dto.js';
import type { TemplatePreviewDto } from './dto/template-preview.dto.js';
import type { SkeletonName } from './skeletons/skeleton-registry.js';
import type { DesignTokens } from './vibe-translations.js';
import type { Slots } from './slot-filler.service.js';
import { TemplatesService } from './templates.service.js';

@Controller('projects/:projectId/templates')
export class TemplatesController {
  constructor(
    private readonly projectsService: ProjectsService,
    private readonly prisma: PrismaService,
    private readonly mjmlCompiler: MjmlCompilerService,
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

    const items: TemplateListItemDto[] = templates.map((t) => {
      const tokens = t.brandSnapshot as unknown as DesignTokens;
      const slots = t.slotDefaults as unknown as Slots;

      // Build SlotMap for MjmlCompilerService
      const slotMap = {
        subject: slots.subjectSamples?.[0] ?? '',
        preheader: slots.preheader ?? '',
        greeting: slots.greeting ?? '',
        body_paragraphs: slots.bodyParagraphs ?? [],
        cta_text: slots.ctaText ?? '',
        cta_url: '',
        signature: '',
        logo_url: tokens.logo_url ?? '',
      };

      let latestVersion = { html: '', text: '' };
      try {
        latestVersion = this.mjmlCompiler.compile(
          (t.name.split('-').slice(1, -1).join('-') as SkeletonName) || 'minimal',
          slotMap,
          tokens,
        );
      } catch {
        // Compile failures return empty preview — template record still returned
      }

      return {
        id: t.id,
        name: t.name,
        isDefault: t.isDefault,
        brandSnapshot: t.brandSnapshot as Record<string, unknown>,
        slotDefaults: t.slotDefaults as Record<string, unknown>,
        latestVersion,
      };
    });

    return { data: items };
  }

  /**
   * GET /api/projects/:projectId/templates/:templateId/preview
   *
   * Compiles and returns { html, text } for a single template.
   * html and text are NEVER stored — compiled fresh per request.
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

    const tokens = template.brandSnapshot as unknown as DesignTokens;
    const slots = template.slotDefaults as unknown as Slots;

    const slotMap = {
      subject: slots.subjectSamples?.[0] ?? '',
      preheader: slots.preheader ?? '',
      greeting: slots.greeting ?? '',
      body_paragraphs: slots.bodyParagraphs ?? [],
      cta_text: slots.ctaText ?? '',
      cta_url: '',
      signature: '',
      logo_url: tokens.logo_url ?? '',
    };

    // Derive skeleton name from template name pattern: "{vibe}-{skeleton}-v1"
    // e.g. "branded_card-branded-card-v1" → skeleton "branded-card"
    const skeletonName = this.deriveSkeletonName(template.name, template.mjmlSkeleton);

    const compiled = this.mjmlCompiler.compile(skeletonName, slotMap, tokens);

    return { data: compiled };
  }

  /**
   * POST /api/projects/:projectId/templates/regenerate
   *
   * Idempotent regeneration:
   *   1. Deletes non-default templates for the project.
   *   2. Enqueues a Template-Pregenerate job with triggeredBy='manual_regen'.
   *
   * Returns { data: { jobId } }.
   */
  @Post('regenerate')
  @HttpCode(202)
  async regenerate(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ): Promise<{ data: { jobId: string } }> {
    const project = await this.projectsService.getOwned(founder.id, projectId);

    // Clear non-default templates (idempotency — allows re-generation)
    await this.prisma.template.deleteMany({
      where: { projectId, isDefault: false },
    });

    // Load active BrandProfile for payload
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
   * Returns the updated TemplateListItem so the frontend can update state immediately.
   */
  @Post(':templateId/default')
  @HttpCode(200)
  async setDefault(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('templateId', ParseUUIDPipe) templateId: string,
  ): Promise<{ data: TemplateListItemDto }> {
    await this.projectsService.getOwned(founder.id, projectId);

    // Delegate the atomic swap + AgentAction emission to TemplatesService.
    await this.templatesService.setDefault(projectId, templateId, founder.id);

    // Re-fetch the updated template to return its current shape.
    const template = await this.prisma.template.findUnique({ where: { id: templateId } });
    if (!template) {
      throw new NotFoundException({ code: 'template_not_found', message: 'Template not found' });
    }

    const tokens = template.brandSnapshot as unknown as DesignTokens;
    const slots = template.slotDefaults as unknown as Slots;

    const slotMap = {
      subject: slots.subjectSamples?.[0] ?? '',
      preheader: slots.preheader ?? '',
      greeting: slots.greeting ?? '',
      body_paragraphs: slots.bodyParagraphs ?? [],
      cta_text: slots.ctaText ?? '',
      cta_url: '',
      signature: '',
      logo_url: tokens.logo_url ?? '',
    };

    let latestVersion = { html: '', text: '' };
    try {
      latestVersion = this.mjmlCompiler.compile(
        this.deriveSkeletonName(template.name, template.mjmlSkeleton),
        slotMap,
        tokens,
      );
    } catch {
      // Compile failures return empty preview — template record still returned
    }

    const item: TemplateListItemDto = {
      id: template.id,
      name: template.name,
      isDefault: template.isDefault,
      brandSnapshot: template.brandSnapshot as Record<string, unknown>,
      slotDefaults: template.slotDefaults as Record<string, unknown>,
      latestVersion,
    };

    return { data: item };
  }

  // ── Private helpers ──────────────────────────────────────────────────────────

  /**
   * Derive the SkeletonName from the template name pattern "{vibe}-{skeleton-name}-v1".
   * Falls back to matching against stored MJML content if the name heuristic is ambiguous.
   *
   * Template name examples:
   *   "minimal-minimal-v1"        → "minimal"
   *   "branded_card-branded-card-v1" → "branded-card"
   *   "editorial-editorial-v1"    → "editorial"
   *   "plain-plain-v1"            → "plain"
   */
  private deriveSkeletonName(templateName: string, _mjmlSkeleton: string): SkeletonName {
    const KNOWN: SkeletonName[] = ['branded-card', 'editorial', 'minimal', 'plain'];

    for (const skeleton of KNOWN) {
      if (templateName.includes(`-${skeleton}-`)) {
        return skeleton;
      }
    }

    // Default fallback
    return 'minimal';
  }
}
