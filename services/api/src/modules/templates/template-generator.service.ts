/**
 * TemplateGeneratorService — orchestrates pre-generation of brand-aware
 * email templates for a project at first activation, using the v2
 * component pipeline.
 *
 * Pipeline:
 *  1. Read the active BrandProfile via BrandProfileService.findActive.
 *  2. Idempotency guard — if (projectId, brandProfileId) already has
 *     persisted Templates, return the existing IDs without re-running
 *     the LLM.
 *  3. Resolve the brand's vibe (one of editorial / branded-card /
 *     minimal / plain).
 *  4. Build design tokens via tokensFromBrandProfile.
 *  5. Open a per-call CostTracker with the $0.10 cap.
 *  6. Call ComponentDataGenerator.generate to produce a default
 *     Composition with slot text populated by Haiku 4.5. Aborts on
 *     TemplateBudgetExceeded.
 *  7. Persist Template + TemplateVersion + AgentAction in one
 *     prisma.$transaction. Sets isDefault=true on the new Template if
 *     no default currently exists for the project.
 *
 * On TemplateBudgetExceeded mid-loop: aborts, no Templates persisted.
 * Best-effort AgentAction with toolName='af_pregenerate_templates_failed'
 * written outside the transaction.
 */

import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ChatSurface } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { BrandProfileService } from '../brand-profile/brand-profile.service.js';
import { CostTracker } from '../brand-profile/cost-tracker.js';
import { tokensFromBrandProfile, vibeFromBrandProfile } from './vibe-translations.js';
import { TemplateBudgetExceeded } from './template-budget-exceeded.js';
import { ComponentDataGenerator } from './components/component-data-generator.service.js';

const TEMPLATE_BUDGET_USD = 0.1;

@Injectable()
export class TemplateGeneratorService {
  private readonly logger = new Logger(TemplateGeneratorService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly brandProfileService: BrandProfileService,
    private readonly dataGenerator: ComponentDataGenerator,
  ) {}

  /**
   * Effective email language for the project (Phase 2). Mirrors
   * SettingsService.resolveLanguage but resolved inline via Prisma to keep the
   * templates module decoupled from the settings module — SettingsModule imports
   * TemplatesModule (for language-change regeneration), so a reverse dependency
   * here would create a module cycle.
   */
  private async resolveLanguage(projectId: string): Promise<string> {
    const setting = await this.prisma.setting.findUnique({
      where: { projectId },
      select: { language: true },
    });
    return setting?.language ?? 'en';
  }

  /**
   * Delete the project's existing templates and re-run pre-generation so the
   * default template is rebuilt in the current `setting.language`. Used when a
   * founder changes the project language (Task 5). The delete step is required
   * because `preGenerateForProject` is idempotent on (projectId, brandProfileId)
   * and would otherwise no-op.
   */
  async regenerateDefaultForProject(projectId: string): Promise<{ templateIds: string[] }> {
    await this.prisma.template.deleteMany({ where: { projectId } });
    return this.preGenerateForProject(projectId);
  }

  async preGenerateForProject(projectId: string): Promise<{ templateIds: string[] }> {
    // ── 1. Active BrandProfile ──────────────────────────────────────────────
    const brandProfile = await this.brandProfileService.findActive(projectId);
    if (!brandProfile) {
      throw new NotFoundException({
        code: 'brand_profile_not_found',
        message: `No active BrandProfile found for project ${projectId}`,
      });
    }

    // ── 2. Idempotency ──────────────────────────────────────────────────────
    const existing = await this.prisma.template.findMany({
      where: { projectId, brandProfileId: brandProfile.id },
      select: { id: true },
    });
    if (existing.length > 0) {
      this.logger.log(
        { projectId, brandProfileId: brandProfile.id, count: existing.length },
        'templates already exist — returning existing IDs',
      );
      return { templateIds: existing.map((t) => t.id) };
    }

    // ── 3. Vibe + tokens ────────────────────────────────────────────────────
    const vibe = vibeFromBrandProfile(brandProfile.vibe);
    const tokens = tokensFromBrandProfile(brandProfile);

    // ── 4. CostTracker ──────────────────────────────────────────────────────
    const costTracker = new CostTracker(TEMPLATE_BUDGET_USD);

    // ── 5. Generate composition + slot text ─────────────────────────────────
    // Resolve the project's email language (Phase 2) so the default template is
    // generated in-language from the start. `moment: 'welcome'` is always passed
    // — the default template is the welcome framing.
    const language = await this.resolveLanguage(projectId);
    let composition;
    let subjectSamples: [string, string, string];
    try {
      const result = await this.dataGenerator.generate({
        brandProfile,
        vibe,
        tokens,
        costTracker,
        language,
        moment: 'welcome',
      });
      composition = result.composition;
      subjectSamples = result.subjectSamples;
    } catch (err) {
      if (err instanceof TemplateBudgetExceeded) {
        await this.recordFailureAgentAction(projectId, err);
        throw err;
      }
      throw err;
    }

    // ── 6. Project lookup for AgentAction.founderId ─────────────────────────
    const project = await this.prisma.project.findFirst({
      where: { id: projectId },
      select: { founderId: true },
    });
    if (!project) {
      throw new NotFoundException({
        code: 'project_not_found',
        message: `Project ${projectId} not found`,
      });
    }

    // ── 7. Default-template detection ───────────────────────────────────────
    const existingDefaultCount = await this.prisma.template.count({
      where: { projectId, isDefault: true },
    });
    const makeDefault = existingDefaultCount === 0;

    // ── 8. Transactional write ──────────────────────────────────────────────
    const slotDefaults = {
      composition,
      subjectSamples,
    } as unknown as import('@prisma/client').Prisma.InputJsonValue;
    const snapshot = {
      composition,
      designTokens: tokens,
      subjectSamples,
      brandProfileId: brandProfile.id,
    } as unknown as import('@prisma/client').Prisma.InputJsonValue;

    const { templateId } = await this.prisma.$transaction(async (tx) => {
      const template = await tx.template.create({
        data: {
          projectId,
          name: `${vibe}-${vibe}-v1`,
          status: 'active',
          isDefault: makeDefault,
          brandProfileId: brandProfile.id,
          brandSnapshot: tokens,
          slotDefaults,
        },
      });

      await tx.templateVersion.create({
        data: {
          templateId: template.id,
          version: 1,
          snapshot,
        },
      });

      await tx.agentAction.create({
        data: {
          founderId: project.founderId,
          projectId,
          surface: ChatSurface.in_app_chat,
          toolName: 'af_pregenerate_templates',
          status: 'executed',
          argsJson: { projectId, vibe },
          afterState: { templateId: template.id },
        },
      });

      return { templateId: template.id };
    });

    this.logger.log(
      { projectId, brandProfileId: brandProfile.id, templateId, vibe },
      'template pre-generated',
    );

    return { templateIds: [templateId] };
  }

  private async recordFailureAgentAction(
    projectId: string,
    err: TemplateBudgetExceeded,
  ): Promise<void> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId },
      select: { founderId: true },
    });
    if (!project) return;
    try {
      await this.prisma.agentAction.create({
        data: {
          founderId: project.founderId,
          projectId,
          surface: ChatSurface.in_app_chat,
          toolName: 'af_pregenerate_templates_failed',
          status: 'failed',
          argsJson: { projectId, reason: err.message },
          errorMessage: err.message,
        },
      });
    } catch (actionErr) {
      this.logger.error({ actionErr: String(actionErr) }, 'Failed to persist failure AgentAction');
    }
  }
}
