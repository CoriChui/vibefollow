import { Inject, Logger, Optional } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { DateTime } from 'luxon';
import type { TrackedUser, TriggerRule } from '@prisma/client';
import { PLAN_LIMITS, SOFT_THROTTLE_RATIO } from '@ai-revenue-manager/shared';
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
    action: 'persisted' | 'skipped' | 'rejected';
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

    // Fetch all active projects.
    // NOTE: The Setting model in v0 does not have an is_paused field; that field
    // was described in the plan but not yet added to the schema. Pausing is handled
    // at project level (ProjectStatus: active/paused_manual/paused_bounce/paused_spam).
    // We only process projects with status='active' — which excludes all paused variants.
    //
    // `plan` + `timezone` + `planExpiresAt` are pulled so we can soft-throttle
    // over-quota projects and skip trial-expired ones in the same loop without
    // a second query per project.
    const projects = await this.prisma.project.findMany({
      where: {
        status: 'active',
      },
      select: { id: true, plan: true, timezone: true, planExpiresAt: true },
    });

    this.logger.log({ count: projects.length }, 'trigger-rules tick — projects to evaluate');

    let totalDraftsEmitted = 0;

    for (const project of projects) {
      const projectId = project.id;
      const startedAt = DateTime.utc().toJSDate();
      let draftsEmitted = 0;

      // ── Trial expiry gate ─────────────────────────────────────────────
      // Projects whose 14-day trial has elapsed are read-only: no new
      // drafts. The founder can still log in to view the queue + upgrade.
      if (
        project.plan === 'trial' &&
        project.planExpiresAt !== null &&
        project.planExpiresAt < new Date()
      ) {
        this.logger.log(
          { projectId, planExpiresAt: project.planExpiresAt },
          'trigger-rules: trial expired — skipping project',
        );
        continue;
      }

      // ── Soft-throttle gate ────────────────────────────────────────────
      // If the project's current-month active-nurtured-user count is at or
      // above SOFT_THROTTLE_RATIO * tier limit, skip new-user intake. The
      // sequence-tick processor still fires existing enrolments, so users
      // already in a sequence keep getting nurtured — only NEW survivors
      // are blocked. Enterprise tier has no cap.
      const limits = PLAN_LIMITS[project.plan];
      if (Number.isFinite(limits.activeNurturedUsers)) {
        const cap = Math.floor(limits.activeNurturedUsers * SOFT_THROTTLE_RATIO);
        const yearMonth = DateTime.utc().setZone(project.timezone).toFormat('yyyy-MM');
        const usage = await this.prisma.monthlyUsage.findUnique({
          where: { projectId_yearMonth: { projectId, yearMonth } },
          select: { activeNurturedUsers: true },
        });
        const currentUsers = usage?.activeNurturedUsers ?? 0;
        if (currentUsers >= cap) {
          this.logger.log(
            { projectId, plan: project.plan, currentUsers, cap },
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
            setting: {
              select: { draftGenerationStrategy: true, voiceInstructions: true },
            },
          },
        });
        const strategy = projectForCohort?.setting?.draftGenerationStrategy ?? 'per_user_sonnet';
        const useCohort = strategy === 'cohort_only' || strategy === 'cohort_with_opener';
        const deferredForCohort = new Map<TriggerRule, TrackedUser[]>();

        for (const { trackedUserId, rule, triggerRuleConfigId, templateId } of survivors) {
          try {
            const sequence = sequencesByRuleConfigId.get(triggerRuleConfigId);
            if (sequence) {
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
                },
                // Strategy is one of: 'cohort_only' | 'cohort_with_opener'
                // (any other value would have failed the useCohort guard above).
                strategy: strategy,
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
