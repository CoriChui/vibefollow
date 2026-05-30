/**
 * SequenceTickProcessor
 *
 * BullMQ worker for the SequenceTick queue. Cron: every 5 minutes (UTC).
 * concurrency=1 — one tick batch at a time.
 *
 * Per active project:
 *  1. Select top-20 enrollments due (nextSendAt <= now, not exited), ordered by
 *     trackedUser.engagementScore DESC (highest engagement first — throttle parity).
 *  2. For each enrollment: call DraftOrchestrator.run() — inherits throttle,
 *     quiet hours, DNS gate, suppression (BR-2).
 *  3. Advance enrollment.currentStep++; set nextSendAt = now + nextStep.delayHours,
 *     OR exit with reason='completed' if last step.
 *  4. exit_on_reply: if Sequence.exitOnReply AND user has Reply since enrolledAt, exit.
 *  5. On DraftOrchestrator error (quiet hours, DNS, suppression): defer silently,
 *     enrollment state NOT advanced.
 */

import { Inject, Logger, Optional } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { QueueName } from '../../queues/queue-names.js';
import { PrismaService } from '../../database/prisma.service.js';
import { AI_ENGINE_DRAFT_ORCHESTRATOR } from '../ai-engine/trigger-engine/trigger-engine.constants.js';
import type { DraftOrchestrator } from '../ai-engine/trigger-engine/trigger-rules.processor.js';

export const SEQUENCE_TICK_JOB_NAME = 'sequence-tick' as const;

/** Minimal no-op fallback when DraftOrchestrator is not yet wired. */
class NoOpOrchestrator implements DraftOrchestrator {
  run(_input: {
    projectId: string;
    trackedUserId: string;
    triggerRule: string;
    templateId?: string;
    sequenceEnrollmentId?: string;
    sequenceStepId?: string;
  }): Promise<{ action: 'persisted' | 'skipped' | 'rejected' }> {
    return Promise.resolve({ action: 'skipped' });
  }
}

@Processor(QueueName.SequenceTick, { concurrency: 1 })
export class SequenceTickProcessor extends WorkerHost {
  private readonly logger = new Logger(SequenceTickProcessor.name);
  private readonly orchestrator: DraftOrchestrator;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() @Inject(AI_ENGINE_DRAFT_ORCHESTRATOR) orchestrator?: DraftOrchestrator,
  ) {
    super();
    this.orchestrator = orchestrator ?? new NoOpOrchestrator();
  }

  async process(_job: Job): Promise<{ projectsProcessed: number; draftsEmitted: number }> {
    const projects = await this.prisma.project.findMany({
      where: { status: 'active' },
      select: { id: true },
    });

    this.logger.log({ count: projects.length }, 'sequence-tick — projects to process');

    let totalDrafts = 0;

    for (const p of projects) {
      const enrollments = await this.prisma.sequenceEnrollment.findMany({
        where: {
          projectId: p.id,
          exitedAt: null,
          nextSendAt: { lte: new Date() },
        },
        include: {
          sequence: {
            include: {
              steps: { orderBy: { position: 'asc' } },
              triggerRuleConfig: { select: { kind: true } },
            },
          },
          trackedUser: {
            select: { id: true, engagementScore: true },
          },
        },
        orderBy: { trackedUser: { engagementScore: 'desc' } },
        take: 20,
      });

      this.logger.log(
        { projectId: p.id, dueEnrollments: enrollments.length },
        'sequence-tick — due enrollments for project',
      );

      for (const en of enrollments) {
        const step = en.sequence.steps[en.currentStep];

        if (!step) {
          // No step at currentStep → sequence completed
          await this.prisma.sequenceEnrollment.update({
            where: { id: en.id },
            data: { exitedAt: new Date(), exitReason: 'completed' },
          });
          continue;
        }

        try {
          // Label the draft with the rule that originally enrolled the user
          // (welcome / payment_failed / etc.) so dashboard filters, the
          // frequency-preset gate's per-rule count, and per-rule analytics
          // see the right value. Sequences not bound to a TriggerRuleConfig
          // (founder-authored standalone sequences) fall back to `custom_segment`.
          const ruleKind = en.sequence.triggerRuleConfig?.kind ?? 'custom_segment';

          const result = await this.orchestrator.run({
            projectId: p.id,
            trackedUserId: en.trackedUserId,
            triggerRule: ruleKind,
            templateId: step.templateId ?? undefined,
            sequenceEnrollmentId: en.id,
            sequenceStepId: step.id,
          });

          // `deduplicated` means an in-flight draft for (project, user,
          // triggerRule) already exists — the orchestrator skipped its LLM
          // call. We still advance the enrollment: the existing draft IS the
          // step's output (the founder sees one draft, not none). Without
          // this, the same enrollment is retried every 5 minutes forever,
          // burning a Sonnet call each time when the catch-on-P2002 fires
          // late (post-LLM).
          if (result.action === 'persisted' || result.action === 'deduplicated') {
            if (result.action === 'persisted') {
              totalDrafts++;
            }

            // Advance to next step or exit
            const nextStep = en.sequence.steps[en.currentStep + 1];
            await this.prisma.sequenceEnrollment.update({
              where: { id: en.id },
              data: nextStep
                ? {
                    currentStep: en.currentStep + 1,
                    nextSendAt: new Date(Date.now() + nextStep.delayHours * 3_600_000),
                  }
                : { exitedAt: new Date(), exitReason: 'completed' },
            });
          }
          // 'skipped' or 'rejected' → do not advance; will retry next tick
        } catch (err) {
          // Quiet hours / DNS / suppression / throttle — defer to next tick
          this.logger.warn({ enrollmentId: en.id, err: String(err) }, 'sequence step deferred');
        }

        // exit_on_reply check (after attempting the step)
        if (en.sequence.exitOnReply) {
          const reply = await this.prisma.reply.findFirst({
            where: {
              projectId: p.id,
              trackedUserId: en.trackedUserId,
              receivedAt: { gte: en.enrolledAt },
            },
            select: { id: true },
          });
          if (reply) {
            await this.prisma.sequenceEnrollment.update({
              where: { id: en.id },
              data: { exitedAt: new Date(), exitReason: 'replied' },
            });
          }
        }
      }
    }

    this.logger.log(
      { projectsProcessed: projects.length, draftsEmitted: totalDrafts },
      'sequence-tick completed',
    );
    return { projectsProcessed: projects.length, draftsEmitted: totalDrafts };
  }
}
