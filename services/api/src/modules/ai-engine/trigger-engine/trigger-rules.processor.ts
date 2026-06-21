import { Inject, Logger, Optional } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { DateTime } from 'luxon';
import type { TrackedUser, TriggerRule } from '@prisma/client';
import {
  PLAN_LIMITS,
  SOFT_THROTTLE_RATIO,
  planAllowsSequences,
  planAllowsPerUserStrategy,
} from '@ai-revenue-manager/shared';
import { QueueName } from '../../../queues/queue-names.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { TriggerEvaluator } from './trigger.evaluator.js';
import { SequenceEnrollmentService } from '../../sequences/sequence-enrollment.service.js';
import {
  AI_ENGINE_DRAFT_ORCHESTRATOR,
  TRIGGER_RULES_JOB_NAME,
} from './trigger-engine.constants.js';
import {
  CohortOrchestratorService,
  ALWAYS_PER_USER_RULES,
} from '../cohort/cohort-orchestrator.service.js';

/** Minimal interface satisfied by the real DraftOrchestrator (ai-engine-module-and-orchestrator task). */
export interface DraftOrchestrator {
  run(input: {
    projectId: string;
    trackedUserId: string;
    triggerRule: string;
    templateId?: string;
    sequenceEnrollmentId?: string;
    sequenceStepId?: string;
  }): Promise<{
    action: 'persisted' | 'skipped' | 'rejected' | 'deduplicated';
  }>;
}

/** No-op default — replaced when DraftOrchestrator is provided by the orchestrator task. */
class NoOpDraftOrchestrator implements DraftOrchestrator {
  run(_input: {
    projectId: string;
    trackedUserId: string;
    triggerRule: string;
    templateId?: string;
    sequenceEnrollmentId?: string;
    sequenceStepId?: string;
  }): Promise<{
    action: 'persisted' | 'skipped' | 'rejected';
  }> {
    return Promise.resolve({ action: 'skipped' });
  }
}

@Processor(QueueName.TriggerRules, { concurrency: 1 })
export class TriggerRulesProcessor extends WorkerHost {
  private readonly logger = new Logger(TriggerRulesProcessor.name);
  private readonly orchestrator: DraftOrchestrator;

  constructor(
    private readonly prisma: PrismaService,
    private readonly evaluator: TriggerEvaluator,
    private readonly enrolment: SequenceEnrollmentService,
    private readonly cohortOrchestrator: CohortOrchestratorService,
    @Optional() @Inject(AI_ENGINE_DRAFT_ORCHESTRATOR) orchestrator?: DraftOrchestrator,
  ) {
    super();
    this.orchestrator = orchestrator ?? new NoOpDraftOrchestrator();
  }

  async process(job: Job): Promise<{ projectsProcessed: number; totalDraftsEmitted: number }> {
    if (job.name !== TRIGGER_RULES_JOB_NAME) {
      this.logger.warn({ jobName: job.name }, 'Unknown job type — discarding');
      return { projectsProcessed: 0, totalDraftsEmitted: 0 };
    }

    // Fetch all active projects with their founder's plan state. Pausing is
    // handled at project level (ProjectStatus); only `status='active'` is
    // processed. Founder.plan, planExpiresAt, and the founder id are needed
    // for the trial-expiry + soft-throttle gates below — both pivot on the
    // founder (Phase 2.5: subscription is founder-scoped, not project-scoped).
    const projects = await this.prisma.project.findMany({
      where: {
        status: 'active',
      },
      select: {
        id: true,
        timezone: true,
        founderId: true,
        founder: { select: { plan: true, planExpiresAt: true } },
      },
    });

    this.logger.log({ count: projects.length }, 'trigger-rules tick — projects to evaluate');

    // Pre-compute pooled active-nurtured-user totals per founder for the
    // current calendar month — soft-throttle compares the founder-wide pool
    // against the founder's plan cap. One groupBy per tick beats per-project
    // queries inside the loop.
    const currentYearMonth = DateTime.utc().toFormat('yyyy-MM');
    const founderTotals = new Map<string, number>();
    if (projects.length > 0) {
      const usageRows = await this.prisma.monthlyUsage.findMany({
        where: {
          yearMonth: currentYearMonth,
          project: { founderId: { in: projects.map((p) => p.founderId) } },
        },
        select: { activeNurturedUsers: true, project: { select: { founderId: true } } },
      });
      for (const row of usageRows) {
        const prev = founderTotals.get(row.project.founderId) ?? 0;
        founderTotals.set(row.project.founderId, prev + row.activeNurturedUsers);
      }
    }

    let totalDraftsEmitted = 0;

    for (const project of projects) {
      const projectId = project.id;
      const startedAt = DateTime.utc().toJSDate();
      let draftsEmitted = 0;

      // ── Trial expiry gate ─────────────────────────────────────────────
      // Founders whose 14-day trial has elapsed have ALL their projects in
      // read-only mode: no new drafts. They can still log in and upgrade.
      if (
        project.founder.plan === 'trial' &&
        project.founder.planExpiresAt !== null &&
        project.founder.planExpiresAt < new Date()
      ) {
        this.logger.log(
          { projectId, founderId: project.founderId, planExpiresAt: project.founder.planExpiresAt },
          'trigger-rules: trial expired — skipping project',
        );
        continue;
      }

      // ── Soft-throttle gate (pooled across founder's projects) ─────────
      // The founder's plan caps active-nurtured-user count summed over all
      // their projects. At 110% of the cap, new-user intake is blocked
      // project-wide. Sequence-tick still fires existing enrolments, so
      // users already in a sequence keep getting nurtured.
      const limits = PLAN_LIMITS[project.founder.plan];
      if (Number.isFinite(limits.activeNurturedUsers)) {
        const cap = Math.floor(limits.activeNurturedUsers * SOFT_THROTTLE_RATIO);
        const currentUsers = founderTotals.get(project.founderId) ?? 0;
        if (currentUsers >= cap) {
          this.logger.log(
            {
              projectId,
              founderId: project.founderId,
              plan: project.founder.plan,
              currentUsers,
              cap,
            },
            'trigger-rules: soft-throttled — skipping new-user intake',
          );
          continue;
        }
      }

      // Create TriggerRuleRun with status=scheduled
      const run = await this.prisma.triggerRuleRun.create({
        data: {
          projectId,
          status: 'scheduled',
          startedAt,
        },
      });

      try {
        const survivors = await this.evaluator.evaluateProject(projectId);

        // Bulk-load the Sequence rows attached to ANY of this tick's matching
        // rule configs in one query. A rule with an attached sequence triggers
        // an enrolment instead of single-shot draft generation; the
        // SequenceTickProcessor handles the per-step delay + send. A rule
        // without a sequence keeps the legacy single-shot path.
        const ruleConfigIds = Array.from(new Set(survivors.map((s) => s.triggerRuleConfigId)));
        const sequencesByRuleConfigId = new Map<string, { id: string }>();
        if (ruleConfigIds.length > 0) {
          const rows = await this.prisma.sequence.findMany({
            where: {
              projectId,
              triggerRuleConfigId: { in: ruleConfigIds },
              status: 'active',
            },
            select: { id: true, triggerRuleConfigId: true },
          });
          for (const row of rows) {
            if (row.triggerRuleConfigId) {
              sequencesByRuleConfigId.set(row.triggerRuleConfigId, { id: row.id });
            }
          }
        }

        let draftsSkipped = 0;
        let draftsRejected = 0;
        let sequenceEnrolments = 0;

        // Phase-2 strategy router: when the project's strategy is cohort-based
        // AND the rule is cohort-eligible (not in ALWAYS_PER_USER_RULES), AND
        // the rule has no attached Sequence (sequences keep the per-user path
        // since each step is per-recipient by design), survivors are DEFERRED
        // to a batched CohortOrchestrator call after the main loop.
        const projectForCohort = await this.prisma.project.findUnique({
          where: { id: projectId },
          select: {
            id: true,
            name: true,
            timezone: true,
            homepageUrl: true,
            plan: true,
            setting: {
              select: {
                draftGenerationStrategy: true,
                voiceInstructions: true,
                language: true,
              },
            },
          },
        });
        // Sequences are a paid feature (per-user by design). Trial projects
        // skip enrollment and fall through to the cheap cohort/per-user path.
        const plan = projectForCohort?.plan ?? 'trial';
        const strategy = projectForCohort?.setting?.draftGenerationStrategy ?? 'per_user_sonnet';
        // per_user_sonnet is a paid-only engine (one Sonnet call per recipient).
        // Enforce at resolution time: a trial — or a downgraded paid account —
        // that still has per_user_sonnet saved is automatically treated as cohort,
        // so no migration/backfill is needed.
        const effectiveStrategy =
          !planAllowsPerUserStrategy(plan) && strategy === 'per_user_sonnet'
            ? 'cohort_with_opener'
            : strategy;
        if (effectiveStrategy !== strategy) {
          this.logger.log(
            { projectId, plan },
            'per_user_sonnet not allowed on plan — forcing cohort_with_opener',
          );
        }
        const useCohort =
          effectiveStrategy === 'cohort_only' || effectiveStrategy === 'cohort_with_opener';
        const deferredForCohort = new Map<TriggerRule, TrackedUser[]>();

        for (const { trackedUserId, rule, triggerRuleConfigId, templateId } of survivors) {
          try {
            const sequence = sequencesByRuleConfigId.get(triggerRuleConfigId);
            if (sequence && !planAllowsSequences(plan)) {
              // Sequences are paid-only. Trial survivors do NOT enroll and do
              // NOT `continue` — they fall through to the cohort/per-user
              // routing below (cohort_with_opener/cohort_only → cohort batch;
              // otherwise a single per-user draft).
              this.logger.log(
                { projectId, rule, plan },
                'sequence skipped — plan does not allow sequences; routing to cohort/per-user',
              );
            } else if (sequence) {
              // Multi-touch path. enroll() is idempotent: if the user already
              // has an active enrolment in any sequence (BR-1: one active per
              // user per project), it returns `already_enrolled` and we skip.
              const enrolResult = await this.enrolment.enroll({
                projectId,
                sequenceId: sequence.id,
                trackedUserId,
              });
              if (enrolResult.result === 'enrolled') {
                sequenceEnrolments++;
                this.logger.log(
                  {
                    projectId,
                    trackedUserId,
                    rule,
                    sequenceId: sequence.id,
                    enrolmentId: enrolResult.enrollmentId,
                  },
                  'survivor enrolled into sequence',
                );
              }
              continue;
            }

            // Cohort path: defer eligible (project, rule, user) to the batched
            // CohortOrchestrator call below. ALWAYS_PER_USER_RULES (payment_failed,
            // trial_expiring) bypass cohort dedup and continue down the per-user
            // path below.
            if (useCohort && !ALWAYS_PER_USER_RULES.has(rule)) {
              const user = await this.prisma.trackedUser.findUnique({
                where: { id: trackedUserId },
              });
              if (user) {
                const list = deferredForCohort.get(rule) ?? [];
                list.push(user);
                deferredForCohort.set(rule, list);
                continue;
              }
              // If the user can't be loaded, fall through to the per-user path
              // — better to attempt once than silently skip.
            }

            const result = await this.orchestrator.run({
              projectId,
              trackedUserId,
              triggerRule: rule,
              ...(templateId != null ? { templateId } : {}),
            });
            if (result.action === 'persisted') {
              draftsEmitted++;
            } else if (result.action === 'skipped') {
              draftsSkipped++;
            } else if (result.action === 'rejected') {
              draftsRejected++;
            }
          } catch (userErr) {
            this.logger.warn(
              { projectId, trackedUserId, rule, err: String(userErr) },
              'draft orchestration failed for user',
            );
          }
        }

        // Post-loop: fire the cohort orchestrator for any deferred rules.
        if (useCohort && deferredForCohort.size > 0 && projectForCohort) {
          const productFactsBlob = await this.loadProductFactsBlob(projectId);
          for (const [rule, users] of deferredForCohort) {
            try {
              const cohortResult = await this.cohortOrchestrator.processBatch({
                projectId,
                triggerRule: rule,
                users,
                project: {
                  id: projectForCohort.id,
                  name: projectForCohort.name,
                  productFactsBlob,
                  timezone: projectForCohort.timezone,
                  voiceInstructions: projectForCohort.setting?.voiceInstructions ?? null,
                  homepageUrl: projectForCohort.homepageUrl ?? null,
                  language: projectForCohort.setting?.language ?? null,
                },
                // Strategy is one of: 'cohort_only' | 'cohort_with_opener'
                // (any other value would have failed the useCohort guard above).
                strategy: effectiveStrategy,
              });
              draftsEmitted += cohortResult.draftsCreated;
              this.logger.log(
                {
                  projectId,
                  rule,
                  cohortsHit: cohortResult.cohortsHit,
                  cohortsGenerated: cohortResult.cohortsGenerated,
                  draftsCreated: cohortResult.draftsCreated,
                  errors: cohortResult.errors.length,
                },
                'cohort batch processed',
              );
            } catch (cohortErr) {
              this.logger.error(
                { projectId, rule, err: String(cohortErr) },
                'cohort batch failed — skipping rule this tick',
              );
            }
          }
        }

        await this.prisma.triggerRuleRun.update({
          where: { id: run.id },
          data: {
            status: 'completed',
            draftsEmitted,
            finishedAt: DateTime.utc().toJSDate(),
          },
        });

        totalDraftsEmitted += draftsEmitted;
        this.logger.log(
          {
            projectId,
            survivors: survivors.length,
            draftsEmitted,
            draftsSkipped,
            draftsRejected,
            sequenceEnrolments,
          },
          'project tick completed',
        );
      } catch (err) {
        const errorMessage = err instanceof Error ? err.message : String(err);
        await this.prisma.triggerRuleRun.update({
          where: { id: run.id },
          data: {
            status: 'failed',
            errorMessage,
            finishedAt: DateTime.utc().toJSDate(),
          },
        });
        this.logger.error({ projectId, err }, 'project tick failed — continuing');
      }
    }

    return { projectsProcessed: projects.length, totalDraftsEmitted };
  }

  /**
   * Load the project's product-facts blob — used to ground cohort drafts. Mirrors
   * the (project → productFacts) join in DraftOrchestrator.
   */
  private async loadProductFactsBlob(projectId: string): Promise<string> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { productFacts: { select: { facts: true } } },
    });
    return project?.productFacts?.facts != null ? JSON.stringify(project.productFacts.facts) : '';
  }
}
