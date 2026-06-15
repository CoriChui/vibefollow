import { HttpException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Project, ProjectStatus, Prisma, Plan } from '@prisma/client';
import { DateTime } from 'luxon';
import { PrismaService } from '../../database/prisma.service.js';
import { MetaConversionsService } from '../meta/meta-conversions.service.js';
import { CreateProjectDto } from './dto/create-project.dto.js';
import {
  STANDARD_RULE_PRIORITY_ORDER,
  defaultPredicateFor,
  defaultCadenceFor,
  defaultSequenceNameFor,
} from '../ai-engine/trigger-engine/rules/index.js';
import { TriggerRuleKind, PLAN_LIMITS } from '@ai-revenue-manager/shared';

export interface BillingOverviewRow {
  projectId: string;
  projectName: string;
  status: ProjectStatus;
  yearMonth: string;
  activeNurturedUsers: number;
  emailsSent: number;
}

export interface BillingOverview {
  /**
   * Founder-level billing state — applies to every project in `projects`.
   * Subscriptions are founder-scoped (Phase 2.5); per-project plan was
   * removed because it duplicated this row and drifted on plan changes.
   */
  founder: {
    plan: Plan;
    planExpiresAt: string | null;
    planAnniversary: string | null;
    /** Days until trial expires; null when not on `trial`. */
    trialDaysLeft: number | null;
    /** PLAN_LIMITS for the founder's plan. Infinity → null over the wire. */
    activeNurturedUsersLimit: number | null;
    projectsLimit: number | null;
    /** Pooled total across all the founder's projects this calendar month. */
    activeNurturedUsersTotal: number;
    usagePercent: number | null;
    cancelAtPeriodEnd: boolean;
    currentPeriodEnd: string | null;
    /**
     * Stripe subscription status when the founder has one — `active`,
     * `past_due`, `canceled`, etc. Null when the founder is on trial
     * with no subscription row. Drives the "Update your payment method"
     * banner on the billing page when `past_due`.
     */
    subscriptionStatus: string | null;
    /** True when the founder has a Stripe customer + subscription — gates the portal button. */
    hasStripeCustomer: boolean;
  };
  projects: BillingOverviewRow[];
}

@Injectable()
export class ProjectsService {
  private readonly logger = new Logger(ProjectsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly metaConversions: MetaConversionsService,
  ) {}

  async create(founderId: string, dto: CreateProjectDto): Promise<Project> {
    // Enforce the project cap per plan tier. Trial/Startup are capped at 1,
    // Growing at 3, Scale at 10, Enterprise unlimited. Throwing 402 here
    // gives the frontend a clean signal to surface an "Upgrade to add more
    // projects" CTA instead of a generic 500.
    const founder = await this.prisma.founder.findUniqueOrThrow({
      where: { id: founderId },
      select: { plan: true },
    });
    const limits = PLAN_LIMITS[founder.plan];
    if (Number.isFinite(limits.projects)) {
      const existingCount = await this.prisma.project.count({ where: { founderId } });
      if (existingCount >= limits.projects) {
        throw new HttpException(
          {
            errors: [
              {
                code: 'project_limit_reached',
                message: `Your ${founder.plan} plan allows up to ${limits.projects} project${
                  limits.projects === 1 ? '' : 's'
                }. Upgrade to add more.`,
              },
            ],
          },
          HttpStatus.PAYMENT_REQUIRED,
        );
      }
    }

    const project = await this.prisma.project.create({
      data: {
        founderId,
        name: dto.name,
        timezone: dto.timezone,
      },
    });

    // Seed 8 default TriggerRuleConfig rows for the new project.
    await this.seedDefaultRuleConfigs(project.id);

    return project;
  }

  async listForFounder(
    founderId: string,
    opts: { offset: number; limit: number },
  ): Promise<{ rows: Project[]; total: number }> {
    const [rows, total] = await Promise.all([
      this.prisma.project.findMany({
        where: { founderId },
        skip: opts.offset,
        take: opts.limit,
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.project.count({ where: { founderId } }),
    ]);
    return { rows, total };
  }

  async getOwned(founderId: string, projectId: string): Promise<Project> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, founderId },
    });

    if (!project) {
      throw new NotFoundException({ code: 'project_not_found', message: 'Project not found' });
    }

    return project;
  }

  /**
   * Manual pause / resume by the founder. Allowed transitions: active ↔ paused_manual.
   * `paused_bounce` and `paused_spam` are reserved for webhook handlers and cannot be
   * set via this path; this is enforced by `UpdateProjectStatusDto`.
   *
   * The trigger-rules processor filters on `status='active'`, so flipping to
   * paused_manual stops new drafts within the next tick.
   */
  async updateStatus(
    founderId: string,
    projectId: string,
    status: typeof ProjectStatus.active | typeof ProjectStatus.paused_manual,
  ): Promise<Project> {
    const before = await this.getOwned(founderId, projectId);

    if (before.status === status) {
      return before;
    }

    const updated = await this.prisma.project.update({
      where: { id: projectId },
      data: { status },
    });

    this.logger.log(
      { projectId, founderId, from: before.status, to: status },
      'project status changed via REST',
    );

    return updated;
  }

  /**
   * Onboarding state snapshot for the SPA wizard. Returns the project
   * row plus the already-persisted step values (productFacts, domain)
   * so each step can hydrate from server state without ever reading
   * localStorage. Added 2026-05-26 as part of the move off
   * per-device scratch.
   */
  async getOnboardingState(
    founderId: string,
    projectId: string,
  ): Promise<{
    project: Project;
    onboardingCompletedStep: number;
    productFacts: { facts: Record<string, unknown> | null } | null;
    domain: { id: string; name: string; dkimVerified: boolean } | null;
  }> {
    const project = await this.getOwned(founderId, projectId);

    const [productFacts, domain] = await Promise.all([
      this.prisma.productFacts.findUnique({
        where: { projectId },
        select: { facts: true },
      }),
      this.prisma.domain.findUnique({
        where: { projectId },
        select: { id: true, name: true, dkimVerified: true },
      }),
    ]);

    return {
      project,
      onboardingCompletedStep: project.onboardingCompletedStep,
      productFacts: productFacts
        ? { facts: productFacts.facts as Record<string, unknown> | null }
        : null,
      domain,
    };
  }

  /**
   * Idempotent advance of `onboardingCompletedStep`. Always MAX(current,
   * toStep) so a step-2 success after step-3 (e.g. founder went back to
   * tweak something) doesn't regress progress.
   */
  async advanceOnboarding(founderId: string, projectId: string, toStep: number): Promise<Project> {
    const before = await this.getOwned(founderId, projectId);
    if (before.onboardingCompletedStep >= toStep) {
      return before;
    }
    const updated = await this.prisma.project.update({
      where: { id: projectId },
      data: { onboardingCompletedStep: toStep },
    });
    this.logger.log(
      { projectId, founderId, from: before.onboardingCompletedStep, to: toStep },
      'project onboarding step advanced',
    );

    // Fire-and-forget Meta funnel events on the real transitions. Event ids
    // are founder-scoped (not project-scoped) and deterministic, so Meta
    // dedupes to once-per-founder even when a founder onboards a 2nd project.
    void this.emitOnboardingFunnel(founderId, before.onboardingCompletedStep, toStep);

    return updated;
  }

  /** Step at/above which onboarding is considered complete (schema: ≥2). */
  private static readonly ONBOARDING_COMPLETE_STEP = 2;

  /**
   * Emit `OnboardingStart` (first advance off 0) and `CompleteOnboarding`
   * (first crossing into ≥2). Best-effort: loads the founder's email, fires
   * via the meta service (a no-op when unconfigured), and never throws.
   */
  private async emitOnboardingFunnel(
    founderId: string,
    fromStep: number,
    toStep: number,
  ): Promise<void> {
    const startedNow = fromStep === 0 && toStep >= 1;
    const finishedNow =
      fromStep < ProjectsService.ONBOARDING_COMPLETE_STEP &&
      toStep >= ProjectsService.ONBOARDING_COMPLETE_STEP;
    if (!startedNow && !finishedNow) return;

    try {
      const founder = await this.prisma.founder.findUnique({
        where: { id: founderId },
        select: { email: true },
      });
      if (!founder) return;

      const base = { email: founder.email, userId: founderId };
      if (startedNow) {
        void this.metaConversions
          .sendCustomEvent('OnboardingStart', {
            ...base,
            metaEventId: `${founderId}:onboarding_start`,
          })
          .catch(() => null);
      }
      if (finishedNow) {
        void this.metaConversions
          .sendCustomEvent('CompleteOnboarding', {
            ...base,
            metaEventId: `${founderId}:onboarding_complete`,
          })
          .catch(() => null);
      }
    } catch (err) {
      this.logger.warn({ founderId, err: String(err) }, 'failed to emit onboarding funnel events');
    }
  }

  /**
   * Founder-editable project details. Either field is optional; the
   * caller is expected to skip the call entirely when both are
   * absent (the controller enforces this). Patch is idempotent — no
   * write when the existing row already matches the desired values.
   */
  async updateDetails(
    founderId: string,
    projectId: string,
    patch: { name?: string; timezone?: string; homepageUrl?: string; assistantName?: string },
  ): Promise<Project> {
    const before = await this.getOwned(founderId, projectId);

    const nextName =
      patch.name !== undefined && patch.name.trim() !== '' ? patch.name.trim() : before.name;
    const nextTimezone =
      patch.timezone !== undefined && patch.timezone.trim() !== ''
        ? patch.timezone.trim()
        : before.timezone;
    // Empty-string homepageUrl is treated as "clear it" — the founder
    // explicitly emptied the field. Undefined is "leave it alone."
    const nextHomepageUrl =
      patch.homepageUrl === undefined
        ? before.homepageUrl
        : patch.homepageUrl.trim() === ''
          ? null
          : patch.homepageUrl.trim();
    // assistantName is NOT NULL with a default at the DB level, so empty-
    // string-as-clear doesn't apply — the founder picking a blank name
    // would just put us back at the default. Treat blank submissions as
    // "keep current" rather than triggering a write to an invalid value.
    const nextAssistantName =
      patch.assistantName !== undefined && patch.assistantName.trim() !== ''
        ? patch.assistantName.trim()
        : before.assistantName;

    if (
      nextName === before.name &&
      nextTimezone === before.timezone &&
      nextHomepageUrl === before.homepageUrl &&
      nextAssistantName === before.assistantName
    ) {
      return before;
    }

    const updated = await this.prisma.project.update({
      where: { id: projectId },
      data: {
        name: nextName,
        timezone: nextTimezone,
        homepageUrl: nextHomepageUrl,
        assistantName: nextAssistantName,
      },
    });

    this.logger.log(
      {
        projectId,
        founderId,
        nameChanged: nextName !== before.name,
        timezoneChanged: nextTimezone !== before.timezone,
        homepageUrlChanged: nextHomepageUrl !== before.homepageUrl,
        assistantNameChanged: nextAssistantName !== before.assistantName,
      },
      'project details updated via REST',
    );

    return updated;
  }

  /**
   * Permanently delete a project the founder owns. The Project row's
   * onDelete: Cascade foreign keys remove every child (tracked users,
   * events, drafts, settings, domain, trigger rules, knowledge base,
   * metering, audit logs). Irreversible.
   */
  async delete(founderId: string, projectId: string): Promise<{ id: string }> {
    await this.getOwned(founderId, projectId); // throws project_not_found if not owned
    await this.prisma.project.delete({ where: { id: projectId } });
    this.logger.log({ projectId, founderId }, 'project deleted');
    return { id: projectId };
  }

  /**
   * Seeds one TriggerRuleConfig row per standard kind for the given project.
   * Idempotent — checks for existing rows before inserting; does NOT overwrite
   * predicateJson if a row already exists (preserves founder customisations).
   *
   * Exported so the backfill script can call it per-project without going through NestJS DI.
   */
  async seedDefaultRuleConfigs(projectId: string): Promise<void> {
    await seedDefaultRuleConfigsForProject(projectId, this.prisma);
  }

  /**
   * Founder billing overview — single founder-level header (plan, pooled
   * limit, pooled usage) plus per-project usage rows. Subscription state
   * is read from the Subscription row when present so cancel_at_period_end
   * + current_period_end flow to the UI.
   */
  async billingOverview(founderId: string): Promise<BillingOverview> {
    const founder = await this.prisma.founder.findUniqueOrThrow({
      where: { id: founderId },
      select: {
        plan: true,
        planExpiresAt: true,
        planAnniversary: true,
        stripeCustomerId: true,
        subscription: {
          select: { cancelAtPeriodEnd: true, currentPeriodEnd: true, status: true },
        },
      },
    });

    const projects = await this.prisma.project.findMany({
      where: { founderId },
      select: { id: true, name: true, status: true, timezone: true },
      orderBy: { createdAt: 'asc' },
    });

    // Pull each project's current-month usage in its own timezone.
    const projectRows = await Promise.all(
      projects.map(async (p) => {
        const yearMonth = DateTime.utc().setZone(p.timezone).toFormat('yyyy-MM');
        const usage = await this.prisma.monthlyUsage.findUnique({
          where: { projectId_yearMonth: { projectId: p.id, yearMonth } },
          select: { activeNurturedUsers: true, emailsSent: true },
        });
        return {
          projectId: p.id,
          projectName: p.name,
          status: p.status,
          yearMonth,
          activeNurturedUsers: usage?.activeNurturedUsers ?? 0,
          emailsSent: usage?.emailsSent ?? 0,
        } satisfies BillingOverviewRow;
      }),
    );

    const activeNurturedUsersTotal = projectRows.reduce(
      (sum, row) => sum + row.activeNurturedUsers,
      0,
    );

    const limits = PLAN_LIMITS[founder.plan];
    const activeNurturedUsersLimit = Number.isFinite(limits.activeNurturedUsers)
      ? limits.activeNurturedUsers
      : null;
    const projectsLimit = Number.isFinite(limits.projects) ? limits.projects : null;
    const usagePercent =
      activeNurturedUsersLimit !== null && activeNurturedUsersLimit > 0
        ? Math.round((activeNurturedUsersTotal / activeNurturedUsersLimit) * 100)
        : null;

    const trialDaysLeft =
      founder.plan === 'trial' && founder.planExpiresAt
        ? Math.max(
            0,
            Math.ceil(DateTime.fromJSDate(founder.planExpiresAt).diff(DateTime.utc(), 'days').days),
          )
        : null;

    return {
      founder: {
        plan: founder.plan,
        planExpiresAt: founder.planExpiresAt?.toISOString() ?? null,
        planAnniversary: founder.planAnniversary?.toISOString() ?? null,
        trialDaysLeft,
        activeNurturedUsersLimit,
        projectsLimit,
        activeNurturedUsersTotal,
        usagePercent,
        cancelAtPeriodEnd: founder.subscription?.cancelAtPeriodEnd ?? false,
        currentPeriodEnd: founder.subscription?.currentPeriodEnd?.toISOString() ?? null,
        subscriptionStatus: founder.subscription?.status ?? null,
        hasStripeCustomer: Boolean(founder.stripeCustomerId && founder.subscription),
      },
      projects: projectRows,
    };
  }
}

/**
 * Pure helper — seeds default TriggerRuleConfig rows for a project AND the
 * matching default Sequence per rule (auto-attached via triggerRuleConfigId).
 *
 * Result shape per kind: `action === 'created' | 'skipped'` reflects the
 * rule-config row; `sequenceAction === 'created' | 'skipped'` reflects the
 * default sequence row. Both are independently idempotent so re-running on a
 * partially-seeded project converges.
 *
 * Why auto-attach a sequence to every rule:
 *   The product positioning is "autonomous Revenue Manager". Asking the
 *   founder to manually convert each rule to a sequence is the configuration
 *   sprawl we're trying to avoid. Each rule kind has a sensible default
 *   cadence (see `default-cadences.ts`); seeding a sequence here means the
 *   trigger engine takes the multi-touch path on first fire without any
 *   founder action. Founders who want to customize cadence can edit the
 *   sequence at /projects/sequences (or via Settings → Targeting) — but
 *   they don't have to.
 *
 * Step `templateId` is intentionally null on the seeded steps. Step CONTENT
 * is generated fresh per-fire by the AI engine using the project's KB +
 * user lifecycle context. The seeded sequence carries CADENCE only.
 *
 * Accepts a raw PrismaService so it can be called from the backfill script
 * as well. The backfill script picks up the new sequence-seeding behavior
 * for existing projects on next run.
 */
export async function seedDefaultRuleConfigsForProject(
  projectId: string,
  prisma: PrismaService,
): Promise<
  Array<{
    kind: TriggerRuleKind;
    action: 'created' | 'skipped';
    sequenceAction: 'created' | 'skipped';
  }>
> {
  const results: Array<{
    kind: TriggerRuleKind;
    action: 'created' | 'skipped';
    sequenceAction: 'created' | 'skipped';
  }> = [];

  for (let i = 0; i < STANDARD_RULE_PRIORITY_ORDER.length; i++) {
    const kind = STANDARD_RULE_PRIORITY_ORDER[i] as TriggerRuleKind;
    const priority = i + 1;

    let ruleConfigId: string;
    let action: 'created' | 'skipped';

    const existing = await prisma.triggerRuleConfig.findFirst({
      where: { projectId, kind },
      select: { id: true },
    });

    if (existing) {
      ruleConfigId = existing.id;
      action = 'skipped';
    } else {
      const predicate = defaultPredicateFor(kind as Exclude<TriggerRuleKind, 'custom_segment'>);
      const created = await prisma.triggerRuleConfig.create({
        data: {
          projectId,
          kind,
          enabled: true,
          priority,
          predicateJson: predicate as unknown as Prisma.InputJsonValue,
        },
        select: { id: true },
      });
      ruleConfigId = created.id;
      action = 'created';
    }

    // Idempotently seed the default sequence + steps for this rule config.
    // BR-3 (sequences.service.ts:99): one sequence per ruleConfig — we
    // mirror that constraint here.
    const sequenceAction = await ensureDefaultSequenceForRuleConfig(
      prisma,
      projectId,
      ruleConfigId,
      kind as Exclude<TriggerRuleKind, 'custom_segment'>,
    );

    results.push({ kind, action, sequenceAction });
  }

  return results;
}

/**
 * Seeds the default Sequence + SequenceSteps for the given rule config if
 * none exists yet. Returns `'skipped'` when a sequence is already attached
 * (any sequence — we don't overwrite a founder's customisation).
 *
 * Status is `active` so the trigger-rules processor takes the multi-touch
 * path immediately — see `trigger-rules.processor.ts:104-117` which only
 * loads sequences with `status: 'active'`.
 */
async function ensureDefaultSequenceForRuleConfig(
  prisma: PrismaService,
  projectId: string,
  triggerRuleConfigId: string,
  kind: Exclude<TriggerRuleKind, 'custom_segment'>,
): Promise<'created' | 'skipped'> {
  const existing = await prisma.sequence.findFirst({
    where: { projectId, triggerRuleConfigId },
    select: { id: true },
  });
  if (existing) return 'skipped';

  const cadence = defaultCadenceFor(kind);
  await prisma.sequence.create({
    data: {
      projectId,
      name: defaultSequenceNameFor(kind),
      status: 'active',
      audienceId: null,
      triggerRuleConfigId,
      steps: {
        create: cadence.map((s) => ({
          position: s.position,
          delayHours: s.delayHours,
          // templateId left null — content is AI-generated per-fire from the
          // project's KB + user lifecycle context, not from a static template.
          templateId: null,
          variantKey: 'A',
        })),
      },
    },
  });
  return 'created';
}
