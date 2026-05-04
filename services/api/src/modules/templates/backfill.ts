/**
 * TemplateBackfillService — seeds a plain default Template for every active
 * project that has no Template row.
 *
 * Per-project logic:
 *  1. Skip projects that already have ≥1 Template row.
 *  2. Find or create a synthetic greyscale BrandProfile if none exists.
 *  3. Derive slot defaults from ProductFacts.facts.productName (if present),
 *     else fall back to project.name.
 *  4. Write Template + TemplateVersion + AgentAction in one prisma.$transaction.
 *  5. Idempotent: re-run skips already-populated projects.
 *  6. Dry-run mode: prints what would happen without writing.
 *
 * Skeleton used: "plain" — the most universally-compatible layout.
 */

import { Injectable, Logger } from '@nestjs/common';
import { ChatSurface } from '@prisma/client';
import { DateTime } from 'luxon';
import { PrismaService } from '../../database/prisma.service.js';
import { SKELETON_SOURCES } from './skeletons/skeleton-registry.js';
import { tokensFromBrandProfile } from './vibe-translations.js';
import type { SlotMap } from './mjml-compiler.service.js';

// ---------------------------------------------------------------------------
// Result type
// ---------------------------------------------------------------------------

export interface BackfillResult {
  created: number;
  skipped: number;
  errors: number;
}

// ---------------------------------------------------------------------------
// Greyscale synthetic palette / typography for projects without brand capture
// ---------------------------------------------------------------------------

const SYNTHETIC_PALETTE = {
  primary: '#222222',
  secondary: '#666666',
  accent: '#888888',
  neutral: '#EEEEEE',
};

const SYNTHETIC_TYPOGRAPHY = {
  display: 'system-ui, sans-serif',
  body: 'system-ui, sans-serif',
};

const SYNTHETIC_VOICE_TOKENS = {
  tone: ['neutral'],
  voiceSamples: [] as string[],
};

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

@Injectable()
export class TemplateBackfillService {
  private readonly logger = new Logger(TemplateBackfillService.name);

  constructor(private readonly prisma: PrismaService) {}

  async backfillAllDefaults(opts?: { dryRun?: boolean }): Promise<BackfillResult> {
    const dryRun = opts?.dryRun ?? false;

    const result: BackfillResult = { created: 0, skipped: 0, errors: 0 };

    // Load all active projects with their productFacts and founderId.
    const projects = await this.prisma.project.findMany({
      where: { status: 'active' },
      select: {
        id: true,
        name: true,
        founderId: true,
        productFacts: { select: { facts: true } },
      },
    });

    for (const project of projects) {
      try {
        const acted = await this.backfillProject(project, dryRun);
        if (acted === 'skipped') {
          result.skipped++;
        } else {
          result.created++;
        }
      } catch (err) {
        result.errors++;
        this.logger.error(
          { projectId: project.id, err: String(err) },
          'backfill failed for project',
        );
      }
    }

    this.logger.log(result, `backfill${dryRun ? ' [dry-run]' : ''} complete`);
    return result;
  }

  // ---------------------------------------------------------------------------
  // Per-project logic
  // ---------------------------------------------------------------------------

  private async backfillProject(
    project: {
      id: string;
      name: string;
      founderId: string;
      productFacts: { facts: unknown } | null;
    },
    dryRun: boolean,
  ): Promise<'created' | 'skipped'> {
    // 1. Skip if any Template already exists.
    const existingCount = await this.prisma.template.count({
      where: { projectId: project.id },
    });

    if (existingCount > 0) {
      if (dryRun) {
        console.log(JSON.stringify({ projectId: project.id, action: 'skipped' }));
      }
      return 'skipped';
    }

    if (dryRun) {
      console.log(JSON.stringify({ projectId: project.id, action: 'created' }));
      return 'created';
    }

    // 2. Find or create a BrandProfile.
    let brandProfile = await this.prisma.brandProfile.findFirst({
      where: { projectId: project.id },
      orderBy: { capturedVersion: 'desc' },
    });

    if (!brandProfile) {
      brandProfile = await this.prisma.brandProfile.create({
        data: {
          projectId: project.id,
          palette: SYNTHETIC_PALETTE,
          typography: SYNTHETIC_TYPOGRAPHY,
          voiceTokens: SYNTHETIC_VOICE_TOKENS,
          vibe: 'plain',
          imageHints: {},
          capturedVersion: 1,
          triggeredBy: 'auto',
          capturedFromUrl: null,
          capturedAt: DateTime.utc().toJSDate(),
        },
      });

      this.logger.log({ projectId: project.id }, 'created synthetic BrandProfile for backfill');
    }

    // 3. Build tokens + slots.
    const tokens = tokensFromBrandProfile(brandProfile);
    const productName = this.extractProductName(project.productFacts?.facts, project.name);

    const slots: SlotMap = {
      subjectSamples: ['Welcome', 'Quick start guide', 'Get started'],
      preheader: 'Your account is ready',
      greeting: 'there',
      body_paragraphs: [`Welcome to ${productName}.`, 'Reply to this email if you need help.'],
      cta_text: 'Open dashboard',
      cta_url: '#',
      signature: 'The team',
      logo_url: '',
    };

    // 4. Transactional write.
    await this.prisma.$transaction(async (tx) => {
      // Cast to Prisma.InputJsonValue to satisfy strict JSON typing.
      const slotsJson = slots as unknown as import('@prisma/client').Prisma.InputJsonValue;
      const tokensJson = tokens as unknown as import('@prisma/client').Prisma.InputJsonValue;

      const template = await tx.template.create({
        data: {
          projectId: project.id,
          name: 'plain-plain-v1',
          status: 'active',
          isDefault: true,
          brandProfileId: brandProfile.id,
          brandSnapshot: tokensJson,
          slotDefaults: slotsJson,
          mjmlSkeleton: SKELETON_SOURCES.plain,
        },
      });

      const snapshot = {
        mjml: SKELETON_SOURCES.plain,
        designTokens: tokens,
        slots: slots as Record<string, unknown>,
        subjectSamples: slots.subjectSamples,
      } as unknown as import('@prisma/client').Prisma.InputJsonValue;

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
          projectId: project.id,
          surface: ChatSurface.in_app_chat,
          toolName: 'af_backfill_default_template',
          status: 'executed',
          argsJson: { projectId: project.id },
          afterState: { templateId: template.id },
        },
      });
    });

    this.logger.log({ projectId: project.id }, 'backfilled default template');
    return 'created';
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private extractProductName(facts: unknown, fallback: string): string {
    if (facts !== null && facts !== undefined && typeof facts === 'object') {
      const f = facts as Record<string, unknown>;
      if (typeof f['productName'] === 'string' && f['productName']) {
        return f['productName'];
      }
      if (typeof f['product_name'] === 'string' && f['product_name']) {
        return f['product_name'];
      }
    }
    return fallback;
  }
}
