/**
 * VoiceCampaignEvaluator — fires drafts for a one_shot Sequence.
 *
 * Pipeline placement: Stage 5b. Called inline by the fire endpoint
 * (POST /voice-campaigns) right after the Sequence row is created.
 * The founder sees their voice command turn into queued drafts
 * within seconds rather than waiting for the next hourly cron tick.
 *
 * Algorithm:
 *   1. Load the sequence + first step + audience predicate.
 *   2. Compile predicate → Prisma where clause (re-uses the audience
 *      DSL the trigger-rules engine consumes).
 *   3. Pull matching tracked users, capped at MAX_USERS_PER_FIRE.
 *      The cap mirrors the existing throttle (20/h/project) at a
 *      safer ceiling — voice campaigns are ad-hoc, not part of the
 *      hourly cohort tick, so we cap separately.
 *   4. For each user, create a Draft row directly with the step's
 *      inline subject + body. Status=pending, deadline = now + 3h
 *      (matches the default review window from the spec).
 *   5. Flip Sequence.status to 'fired' so the founder sees it move
 *      out of 'draft'.
 *
 * v1 limitations (intentional, callers know):
 *   - Only step 1 of the sequence is fired immediately. Subsequent
 *     steps wait for the hourly cohort cron to advance enrolment;
 *     that wiring lands in a follow-up. For most one_shot voice
 *     campaigns step 1 is the whole campaign anyway.
 *   - No respect for project-level pause (paused_manual /
 *     paused_bounce / paused_spam). A paused project running a voice
 *     campaign creates pending drafts that the send pipeline will
 *     then refuse to send — same gating, just at a different layer.
 */

import { Injectable, Logger } from '@nestjs/common';
import { Prisma, TriggerRule } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { compilePredicate } from '../trigger-rules/index.js';

const MAX_USERS_PER_FIRE = 100;
const DEFAULT_REVIEW_HOURS = 3;

export interface FireResult {
  /** Number of Draft rows created. May be 0 if the audience matches no users. */
  draftsCreated: number;
  /** When the founder's review window expires and auto-send kicks in. */
  firstSendEarliest: Date;
  /** Sequence row after status flip — `fired` on success, `errored` on caller-bubbled failure. */
  sequenceStatus: 'archived' | 'errored';
}

@Injectable()
export class VoiceCampaignEvaluator {
  private readonly logger = new Logger(VoiceCampaignEvaluator.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Fire drafts for the named sequence. Errors bubble — the caller
   * (the fire endpoint) wraps the whole thing in its own transaction
   * already, so a failure here rolls back the sequence creation.
   */
  async fireNow(sequenceId: string): Promise<FireResult> {
    const sequence = await this.prisma.sequence.findUniqueOrThrow({
      where: { id: sequenceId },
      include: {
        steps: { orderBy: { position: 'asc' }, take: 1 },
        audience: { select: { id: true, predicateJson: true } },
      },
    });
    const step = sequence.steps[0];
    if (!step) {
      this.logger.warn({ sequenceId }, 'voice campaign has no steps; nothing to fire');
      return {
        draftsCreated: 0,
        firstSendEarliest: new Date(),
        sequenceStatus: 'archived',
      };
    }
    if (!sequence.audience) {
      this.logger.warn({ sequenceId }, 'voice campaign has no audience attached');
      return {
        draftsCreated: 0,
        firstSendEarliest: new Date(),
        sequenceStatus: 'archived',
      };
    }

    // Compile the audience predicate to a Prisma where filter.
    const audienceWhere = compilePredicate(sequence.audience.predicateJson);

    const matchingUsers = await this.prisma.trackedUser.findMany({
      where: {
        projectId: sequence.projectId,
        // Defensive: skip users the founder has manually disabled.
        // Suppression rows (bounce / complaint) are checked at send time
        // by the existing send pipeline, not here, so we don't
        // double-filter.
        manuallyDisabled: false,
        ...(audienceWhere as Prisma.TrackedUserWhereInput),
      },
      take: MAX_USERS_PER_FIRE,
      select: { id: true },
    });

    if (matchingUsers.length === 0) {
      await this.prisma.sequence.update({
        where: { id: sequenceId },
        // SequenceStatus has no 'fired' value — `archived` is the
        // existing terminal state and matches the spec's "fire once,
        // then archive themselves" language for one_shot sequences.
        data: { status: 'archived' },
      });
      return {
        draftsCreated: 0,
        firstSendEarliest: new Date(),
        sequenceStatus: 'archived',
      };
    }

    const now = new Date();
    const deadline = new Date(now.getTime() + DEFAULT_REVIEW_HOURS * 60 * 60 * 1000);

    // Create one Draft per matching user, then flip the sequence to fired.
    // Done in a transaction so partial fires (some drafts created, sequence
    // never flips) are impossible.
    const { count } = await this.prisma.$transaction(async (tx) => {
      const result = await tx.draft.createMany({
        data: matchingUsers.map((user) => ({
          projectId: sequence.projectId,
          trackedUserId: user.id,
          // 'custom_segment' is the existing TriggerRule enum value for
          // audience-driven (non-built-in) campaigns. Voice campaigns
          // ride the same enum so reporting + filters work without a
          // schema change.
          triggerRule: TriggerRule.custom_segment,
          status: 'pending',
          subject: step.subject,
          bodyText: step.bodyText,
          bodyHtml: step.bodyHtml,
          deadlineAt: deadline,
        })),
      });
      await tx.sequence.update({
        where: { id: sequenceId },
        // SequenceStatus has no 'fired' value — `archived` is the
        // existing terminal state and matches the spec's "fire once,
        // then archive themselves" language for one_shot sequences.
        data: { status: 'archived' },
      });
      return result;
    });

    this.logger.log(
      {
        sequenceId,
        projectId: sequence.projectId,
        draftsCreated: count,
        deadline: deadline.toISOString(),
      },
      'voice campaign fired',
    );

    return {
      draftsCreated: count,
      firstSendEarliest: deadline,
      sequenceStatus: 'archived',
    };
  }
}
