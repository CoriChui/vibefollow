import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { BrandProfileService } from '../brand-profile/brand-profile.service.js';
import { ComponentDataGenerator } from '../templates/components/component-data-generator.service.js';
import { CostTracker } from '../brand-profile/cost-tracker.js';
import {
  STARTER_MOMENTS,
  fallbackSlotsFor,
  type StarterMoment,
} from '../templates/components/starter-email-moments.js';
import type { OnboardingStarterEmail } from '@prisma/client';
import { tokensFromBrandProfile, vibeFromBrandProfile } from '../templates/vibe-translations.js';
import { StarterEmailRenderer } from './starter-email.renderer.js';
import type { Vibe } from '../templates/components/types.js';
import type { DesignTokens } from '../templates/vibe-translations.js';

const STARTER_BUDGET_USD = 0.1;

@Injectable()
export class StarterEmailService {
  private readonly logger = new Logger(StarterEmailService.name);

  /** Starters are grounded in ProductFacts when available. Facts are written
   *  by the import critical path (~6-8s) and usually beat brand capture
   *  (~7-8s), but on a race loss we wait briefly rather than generating
   *  ungrounded copy. After the timeout we proceed without facts — the
   *  generator already treats them as optional. */
  private static readonly FACTS_WAIT_MS = 10_000;
  private static readonly FACTS_POLL_MS = 1_000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly brandProfileService: BrandProfileService,
    private readonly generator: ComponentDataGenerator,
    private readonly renderer: StarterEmailRenderer,
  ) {}

  private async waitForProductFacts(projectId: string): Promise<void> {
    const deadline = Date.now() + StarterEmailService.FACTS_WAIT_MS;
    while (Date.now() < deadline) {
      const row = await this.prisma.productFacts.findUnique({ where: { projectId } });
      if (row) return;
      await new Promise((r) => setTimeout(r, StarterEmailService.FACTS_POLL_MS));
    }
    this.logger.warn({ projectId }, 'product facts not ready after wait — generating without them');
  }

  async generateAll(projectId: string): Promise<void> {
    // Wait briefly for ProductFacts — usually a no-op (facts beat brand capture),
    // but guards against the race where brand capture finishes first.
    await this.waitForProductFacts(projectId);

    // 1. Load active brand profile — defensive no-op when absent.
    const brandProfile = await this.brandProfileService.findActive(projectId);
    if (!brandProfile) {
      this.logger.warn({ projectId }, 'no brand profile; skipping starter emails');
      return;
    }

    // 2. Idempotency guard — skip if every moment already has a ready row.
    const existing = await this.prisma.onboardingStarterEmail.findMany({
      where: { projectId },
    });
    if (existing.length === STARTER_MOMENTS.length && existing.every((r) => r.status === 'ready')) {
      return;
    }

    // 3. Upsert a pending row per moment (noop when the row already exists).
    for (const moment of STARTER_MOMENTS) {
      await this.prisma.onboardingStarterEmail.upsert({
        where: { projectId_moment: { projectId, moment } },
        create: { projectId, moment, status: 'pending' },
        update: {},
      });
    }

    // 4. Derive design tokens and vibe from the brand profile.
    const costTracker = new CostTracker(STARTER_BUDGET_USD);
    const tokens = tokensFromBrandProfile(brandProfile);
    const vibe = vibeFromBrandProfile(brandProfile.vibe);

    // 4b. Resolve the project's email language (Phase 2) so the starter samples
    //     the founder sees are in the same language as their real lifecycle
    //     emails. NULL ⇒ `en` (existing English projects are unaffected).
    const setting = await this.prisma.setting.findUnique({
      where: { projectId },
      select: { language: true },
    });
    const language = setting?.language ?? 'en';

    // 5. welcome first — the reveal auto-selects the first ready moment, so
    //    this cuts time-to-first-content by one generation (~3 s).
    //    Each moment is independently fallback-safe — a single failure never
    //    blocks the others.
    await this.generateOne(
      projectId,
      STARTER_MOMENTS[0],
      brandProfile,
      vibe,
      tokens,
      costTracker,
      language,
    );
    await Promise.all(
      STARTER_MOMENTS.slice(1).map((m) =>
        this.generateOne(projectId, m, brandProfile, vibe, tokens, costTracker, language),
      ),
    );
  }

  private async generateOne(
    projectId: string,
    moment: StarterMoment,
    brandProfile: NonNullable<Awaited<ReturnType<BrandProfileService['findActive']>>>,
    vibe: Vibe,
    tokens: DesignTokens,
    costTracker: CostTracker,
    language: string,
  ): Promise<void> {
    try {
      const { composition, subjectSamples } = await this.generator.generate({
        brandProfile,
        vibe,
        tokens,
        costTracker,
        moment,
        language,
      });
      const { html, text } = await this.renderer.renderComposition(projectId, composition, tokens);
      await this.write(projectId, moment, { subjectSamples, html, text, isFallback: false });
    } catch (err) {
      this.logger.warn(
        { projectId, moment, err: String(err) },
        'starter email generation failed — writing fallback',
      );
      const slots = fallbackSlotsFor(moment);
      try {
        const { html, text } = await this.renderer.renderFromSlots(projectId, vibe, tokens, slots);
        await this.write(projectId, moment, {
          subjectSamples: slots.subjectSamples,
          html,
          text,
          isFallback: true,
        });
      } catch (fallbackErr) {
        this.logger.error(
          { projectId, moment, err: String(fallbackErr) },
          'fallback render/write failed — writing minimal ready row',
        );
        await this.prisma.onboardingStarterEmail.update({
          where: { projectId_moment: { projectId, moment } },
          data: {
            status: 'ready',
            subjectSamples: slots.subjectSamples,
            html: '',
            text: slots.bodyParagraphs.join('\n\n'),
            isFallback: true,
          },
        });
      }
    }
  }

  private async write(
    projectId: string,
    moment: StarterMoment,
    data: {
      subjectSamples: readonly string[];
      html: string;
      text: string;
      isFallback: boolean;
    },
  ): Promise<void> {
    await this.prisma.onboardingStarterEmail.update({
      where: { projectId_moment: { projectId, moment } },
      data: {
        status: 'ready',
        subjectSamples: data.subjectSamples as string[],
        html: data.html,
        text: data.text,
        isFallback: data.isFallback,
      },
    });
  }

  async list(projectId: string) {
    return this.prisma.onboardingStarterEmail.findMany({
      where: { projectId },
      orderBy: { createdAt: 'asc' },
    });
  }

  async getByMoment(
    projectId: string,
    moment: StarterMoment,
  ): Promise<OnboardingStarterEmail | null> {
    return this.prisma.onboardingStarterEmail.findUnique({
      where: { projectId_moment: { projectId, moment } },
    });
  }
}
