import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Project, ProjectStatus, Prisma, Plan } from '@prisma/client';
import { DateTime } from 'luxon';
import { PrismaService } from '../../database/prisma.service.js';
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
  plan: Plan;
  planExpiresAt: string | null;
  planAnniversary: string | null;
  status: ProjectStatus;
  yearMonth: string;
  activeNurturedUsers: number;
  limit: number | null;
  usagePercent: number | null;
  emailsSent: number;
  /** Days until trial expires; null when not on `trial`. */
  trialDaysLeft: number | null;
}

@Injectable()
export class ProjectsService {
  private readonly logger = new Logger(ProjectsService.name);

  constructor(private readonly prisma: PrismaService) {}

  async create(founderId: string, dto: CreateProjectDto): Promise<Project> {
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
   * Per-founder billing overview — one row per project with plan, current-
   * month active nurtured users, tier limit, and trial countdown. Powers the
   * Phase-1 admin "Usage vs Plan" widget. Reads the existing MonthlyUsage
   * row for the current calendar month per project; falls back to zero when
   * the metering cron hasn't recomputed yet this month.
   */
  async billingOverview(founderId: string): Promise<BillingOverviewRow[]> {
    const projects = await this.prisma.project.findMany({
      where: { founderId },
      select: {
        id: true,
        name: true,
        plan: true,
        planExpiresAt: true,
        planAnniversary: true,
        status: true,
        timezone: true,
      },
      orderBy: { createdAt: 'asc' },
    });

    if (projects.length === 0) return [];

    // Each project's "current month" is computed in its own timezone, so we
    // query MonthlyUsage rows per-project rather than in one bulk lookup.
    const rows = await Promise.all(
      projects.map(async (p) => {
        const yearMonth = DateTime.utc().setZone(p.timezone).toFormat('yyyy-MM');
        const usage = await this.prisma.monthlyUsage.findUnique({
          where: { projectId_yearMonth: { projectId: p.id, yearMonth } },
          select: { activeNurturedUsers: true, emailsSent: true },
        });

        const limits = PLAN_LIMITS[p.plan];
        const limit = Number.isFinite(limits.activeNurturedUsers)
          ? limits.activeNurturedUsers
          : null;
        const activeNurturedUsers = usage?.activeNurturedUsers ?? 0;
        const usagePercent =
          limit !== null && limit > 0 ? Math.round((activeNurturedUsers / limit) * 100) : null;

        const trialDaysLeft =
          p.plan === 'trial' && p.planExpiresAt
            ? Math.max(
                0,
                Math.ceil(DateTime.fromJSDate(p.planExpiresAt).diff(DateTime.utc(), 'days').days),
              )
            : null;

        return {
          projectId: p.id,
          projectName: p.name,
          plan: p.plan,
          planExpiresAt: p.planExpiresAt?.toISOString() ?? null,
          planAnniversary: p.planAnniversary?.toISOString() ?? null,
          status: p.status,
          yearMonth,
          activeNurturedUsers,
          limit,
          usagePercent,
          emailsSent: usage?.emailsSent ?? 0,
          trialDaysLeft,
        } satisfies BillingOverviewRow;
      }),
    );

    return rows;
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
