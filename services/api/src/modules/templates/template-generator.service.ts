/**
 * TemplateGeneratorService — orchestrates pre-generation of brand-aware email
 * templates for a project at first activation.
 *
 * preGenerateForProject():
 *  1. Reads the active BrandProfile via BrandProfileService.findActive.
 *  2. Idempotency guard: returns existing template IDs if (projectId, brandProfileId)
 *     already has persisted Templates.
 *  3. Picks skeletons via VIBE_TO_SKELETONS[vibe].
 *  4. Builds design tokens via tokensFromBrandProfile.
 *  5. Creates a per-call CostTracker($0.10 cap).
 *  6. For each skeleton: calls SlotFillerService.generateSlots (accumulates cost).
 *     Aborts loop on TemplateBudgetExceeded.
 *  7. Persists Template + TemplateVersion in ONE prisma.$transaction.
 *     Sets isDefault=true on the first Template if none currently exists for the project.
 *     Emits AgentAction per Template inside the same transaction.
 *  8. Returns { templateIds }.
 *
 * On TemplateBudgetExceeded (mid-loop): aborts, no Templates persisted.
 * Best-effort AgentAction with toolName='af_pregenerate_templates_failed' written
 * outside the transaction.
 */

import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ChatSurface } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { BrandProfileService } from '../brand-profile/brand-profile.service.js';
import { CostTracker } from '../brand-profile/cost-tracker.js';
import {
  SKELETON_SOURCES,
  VIBE_TO_SKELETONS,
  type SkeletonName,
} from './skeletons/skeleton-registry.js';
import { tokensFromBrandProfile } from './vibe-translations.js';
import { SlotFillerService, type Slots } from './slot-filler.service.js';
import { TemplateBudgetExceeded } from './template-budget-exceeded.js';

// ── Constants ──────────────────────────────────────────────────────────────────

const TEMPLATE_BUDGET_USD = 0.1;

// ── Service ────────────────────────────────────────────────────────────────────

@Injectable()
export class TemplateGeneratorService {
  private readonly logger = new Logger(TemplateGeneratorService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly brandProfileService: BrandProfileService,
    private readonly slotFiller: SlotFillerService,
  ) {}

  async preGenerateForProject(projectId: string): Promise<{ templateIds: string[] }> {
    // ── 1. Load active BrandProfile ──────────────────────────────────────────
    const brandProfile = await this.brandProfileService.findActive(projectId);
    if (!brandProfile) {
      throw new NotFoundException({
        code: 'brand_profile_not_found',
        message: `No active BrandProfile found for project ${projectId}`,
      });
    }

    // ── 2. Idempotency check ──────────────────────────────────────────────────
    const existingCount = await this.prisma.template.count({
      where: { projectId, brandProfileId: brandProfile.id },
    });
    if (existingCount > 0) {
      const existing = await this.prisma.template.findMany({
        where: { projectId, brandProfileId: brandProfile.id },
        select: { id: true },
      });
      this.logger.log(
        { projectId, brandProfileId: brandProfile.id, count: existing.length },
        'templates already exist — returning existing IDs',
      );
      return { templateIds: existing.map((t) => t.id) };
    }

    // ── 3. Pick skeletons + build tokens ─────────────────────────────────────
    const skeletons = VIBE_TO_SKELETONS[brandProfile.vibe];
    const tokens = tokensFromBrandProfile(brandProfile);

    // ── 4. Per-project CostTracker ────────────────────────────────────────────
    const costTracker = new CostTracker(TEMPLATE_BUDGET_USD);

    // ── 5. Generate slots for each skeleton ───────────────────────────────────
    type SlotEntry = { skeletonName: SkeletonName; slots: Slots };
    const slotEntries: SlotEntry[] = [];

    let budgetError: TemplateBudgetExceeded | null = null;

    for (const skeletonName of skeletons) {
      try {
        const slots = await this.slotFiller.generateSlots({
          brandProfile,
          skeletonName,
          tokens,
          costTracker,
        });
        slotEntries.push({ skeletonName, slots });
      } catch (err) {
        if (err instanceof TemplateBudgetExceeded) {
          budgetError = err;
          break;
        }
        throw err;
      }
    }

    // ── Handle budget exceeded: abort with best-effort AgentAction ─────────────
    if (budgetError !== null) {
      // Load project for founderId
      const project = await this.prisma.project.findFirst({
        where: { id: projectId },
        select: { founderId: true },
      });

      if (project) {
        try {
          await this.prisma.agentAction.create({
            data: {
              founderId: project.founderId,
              projectId,
              surface: ChatSurface.in_app_chat,
              toolName: 'af_pregenerate_templates_failed',
              status: 'failed',
              argsJson: { projectId, reason: budgetError.message },
              errorMessage: budgetError.message,
            },
          });
        } catch (actionErr) {
          this.logger.error(
            { actionErr: String(actionErr) },
            'Failed to persist failure AgentAction',
          );
        }
      }

      throw budgetError;
    }

    // ── 6. Load project for founderId (needed for AgentAction) ────────────────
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

    // ── 7. Determine if any existing default already exists for this project ──
    const existingDefault = await this.prisma.template.count({
      where: { projectId, isDefault: true },
    });
    const hasExistingDefault = existingDefault > 0;

    // ── 8. Transactional write: Templates + TemplateVersions + AgentActions ───
    const createdIds: string[] = [];

    await this.prisma.$transaction(async (tx) => {
      let isFirst = true;

      for (const { skeletonName, slots } of slotEntries) {
        // Build snapshot (MJML-only — raw HTML never persisted)
        const snapshot = {
          mjml: SKELETON_SOURCES[skeletonName],
          designTokens: tokens,
          slots,
          subjectSamples: slots.subjectSamples,
        };

        // Determine if this template should be the default
        const makeDefault = isFirst && !hasExistingDefault;

        // Create Template row
        const template = await tx.template.create({
          data: {
            projectId,
            name: `${brandProfile.vibe}-${skeletonName}-v1`,
            status: 'active',
            isDefault: makeDefault,
            brandProfileId: brandProfile.id,
            brandSnapshot: tokens,
            slotDefaults: slots,
            mjmlSkeleton: SKELETON_SOURCES[skeletonName],
          },
        });

        // Create TemplateVersion row (version=1, snapshot is MJML-only)
        await tx.templateVersion.create({
          data: {
            templateId: template.id,
            version: 1,
            snapshot: snapshot,
          },
        });

        // Emit AgentAction in the same transaction
        await tx.agentAction.create({
          data: {
            founderId: project.founderId,
            projectId,
            surface: ChatSurface.in_app_chat,
            toolName: 'af_pregenerate_templates',
            status: 'executed',
            argsJson: { projectId, skeletonName },
            afterState: { templateId: template.id },
          },
        });

        createdIds.push(template.id);
        isFirst = false;
      }
    });

    this.logger.log(
      { projectId, brandProfileId: brandProfile.id, count: createdIds.length },
      'templates pre-generated',
    );

    return { templateIds: createdIds };
  }
}
