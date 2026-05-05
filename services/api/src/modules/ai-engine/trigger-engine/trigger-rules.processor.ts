import { Inject, Logger, Optional } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { DateTime } from 'luxon';
import { QueueName } from '../../../queues/queue-names.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { TriggerEvaluator } from './trigger.evaluator.js';
import { SequenceEnrollmentService } from '../../sequences/sequence-enrollment.service.js';
import {
  AI_ENGINE_DRAFT_ORCHESTRATOR,
  TRIGGER_RULES_JOB_NAME,
} from './trigger-engine.constants.js';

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
    const projects = await this.prisma.project.findMany({
      where: {
        status: 'active',
      },
      select: { id: true },
    });

    this.logger.log({ count: projects.length }, 'trigger-rules tick — projects to evaluate');

    let totalDraftsEmitted = 0;

    for (const { id: projectId } of projects) {
      const startedAt = DateTime.utc().toJSDate();
      let draftsEmitted = 0;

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
}
