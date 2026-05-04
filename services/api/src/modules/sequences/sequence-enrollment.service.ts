/**
 * SequenceEnrollmentService
 *
 * Manages enrollment of TrackedUsers into Sequences.
 *
 * Business rules enforced here:
 *   - BR-1: Only one active enrollment per (projectId, trackedUserId) at any time.
 *     App-layer SELECT-before-INSERT + DB partial unique as race protection.
 *   - enroll(): returns already_enrolled if conflict exists; returns enrolled + firstSendAt otherwise.
 *   - reEnroll(): requires a confirmationToken (feature 05 RedisConfirmationStore pattern).
 *     Atomically terminates prior enrollment and inserts the new one.
 *   - pauseSequence(): bulk-null nextSendAt for all active enrollments in a sequence.
 *   - resumeSequence(): bulk-set nextSendAt=now() for paused enrollments.
 */

import { Injectable, Logger, PreconditionFailedException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';

/** Thrown inside a Prisma transaction to signal an existing active enrollment conflict. */
class EnrollmentConflictError extends Error {
  constructor(public readonly conflictingSequenceId: string) {
    super('active_enrollment_exists');
    this.name = 'EnrollmentConflictError';
  }
}

export type EnrollResult =
  | { result: 'enrolled'; enrollmentId: string; firstSendAt: Date }
  | { result: 'already_enrolled'; conflictingSequenceId: string };

export interface EnrollOpts {
  projectId: string;
  sequenceId: string;
  trackedUserId: string;
}

export interface ReEnrollOpts extends EnrollOpts {
  confirmationToken: string;
}

@Injectable()
export class SequenceEnrollmentService {
  private readonly logger = new Logger(SequenceEnrollmentService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Enrolls a TrackedUser in a Sequence.
   *
   * Steps:
   *  1. Load sequence + steps[0].
   *  2. In a transaction:
   *     a. SELECT existing active enrollment for (projectId, trackedUserId).
   *     b. If exists → return already_enrolled.
   *     c. INSERT enrollment with currentStep=0, nextSendAt=now+steps[0].delayHours.
   *     d. Catch P2002 (race) → return already_enrolled.
   */
  async enroll(opts: EnrollOpts): Promise<EnrollResult> {
    const { projectId, sequenceId, trackedUserId } = opts;

    const sequence = await this.prisma.sequence.findFirst({
      where: { id: sequenceId, projectId },
      include: { steps: { orderBy: { position: 'asc' }, take: 1 } },
    });

    if (!sequence) {
      throw new Error(`Sequence ${sequenceId} not found in project ${projectId}`);
    }

    const firstStep = sequence.steps[0];
    const firstSendAt = firstStep
      ? new Date(Date.now() + firstStep.delayHours * 3_600_000)
      : new Date();

    try {
      const enrollment = await this.prisma.$transaction(async (tx) => {
        // App-layer check (SELECT before INSERT)
        const existing = await tx.sequenceEnrollment.findFirst({
          where: { projectId, trackedUserId, exitedAt: null },
          select: { id: true, sequenceId: true },
        });
        if (existing) {
          // Signal conflict via a proper Error subclass (caught below)
          throw new EnrollmentConflictError(existing.sequenceId);
        }

        return tx.sequenceEnrollment.create({
          data: {
            sequenceId,
            projectId,
            trackedUserId,
            currentStep: 0,
            nextSendAt: firstSendAt,
            enrolledAt: new Date(),
          },
        });
      });

      return { result: 'enrolled', enrollmentId: enrollment.id, firstSendAt };
    } catch (err) {
      // App-layer conflict
      if (err instanceof EnrollmentConflictError) {
        return {
          result: 'already_enrolled',
          conflictingSequenceId: err.conflictingSequenceId,
        };
      }

      // DB-layer race: P2002 from partial unique one_active_enrollment_per_user_per_project
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        // Find the conflicting enrollment to return its sequenceId
        const existing = await this.prisma.sequenceEnrollment.findFirst({
          where: { projectId, trackedUserId, exitedAt: null },
          select: { sequenceId: true },
        });
        return {
          result: 'already_enrolled',
          conflictingSequenceId: existing?.sequenceId ?? sequenceId,
        };
      }

      throw err;
    }
  }

  /**
   * Re-enrolls a TrackedUser, replacing any active enrollment.
   *
   * Requires a confirmationToken to prevent accidental re-enrollment.
   * Token validation is done by the caller (controller/tool) before calling this method.
   *
   * Steps:
   *  1. Verify confirmationToken is provided (not null/empty) — 412 otherwise.
   *  2. In single tx: UPDATE prior active enrollment {exitedAt=now, exitReason='superseded'}; INSERT new.
   */
  async reEnroll(opts: ReEnrollOpts): Promise<EnrollResult> {
    const { projectId, sequenceId, trackedUserId, confirmationToken } = opts;

    if (!confirmationToken) {
      throw new PreconditionFailedException({
        code: 'confirmation_required',
        message: 'A confirmationToken is required to re-enroll a user already in a sequence',
      });
    }

    const sequence = await this.prisma.sequence.findFirst({
      where: { id: sequenceId, projectId },
      include: { steps: { orderBy: { position: 'asc' }, take: 1 } },
    });

    if (!sequence) {
      throw new Error(`Sequence ${sequenceId} not found in project ${projectId}`);
    }

    const firstStep = sequence.steps[0];
    const firstSendAt = firstStep
      ? new Date(Date.now() + firstStep.delayHours * 3_600_000)
      : new Date();

    const enrollment = await this.prisma.$transaction(async (tx) => {
      // Terminate prior active enrollment(s)
      await tx.sequenceEnrollment.updateMany({
        where: { projectId, trackedUserId, exitedAt: null },
        data: { exitedAt: new Date(), exitReason: 'superseded' },
      });

      // Insert new enrollment
      return tx.sequenceEnrollment.create({
        data: {
          sequenceId,
          projectId,
          trackedUserId,
          currentStep: 0,
          nextSendAt: firstSendAt,
          enrolledAt: new Date(),
        },
      });
    });

    this.logger.log(
      { projectId, sequenceId, trackedUserId, enrollmentId: enrollment.id },
      'User re-enrolled',
    );
    return { result: 'enrolled', enrollmentId: enrollment.id, firstSendAt };
  }

  /**
   * Bulk-pauses all active enrollments in a sequence by nulling nextSendAt.
   * Preserves currentStep.
   */
  async pauseSequence(projectId: string, sequenceId: string): Promise<{ pausedCount: number }> {
    const result = await this.prisma.sequenceEnrollment.updateMany({
      where: { sequenceId, projectId, exitedAt: null, nextSendAt: { not: null } },
      data: { nextSendAt: null },
    });
    return { pausedCount: result.count };
  }

  /**
   * Bulk-resumes paused enrollments (those with nextSendAt=NULL) by setting nextSendAt=now().
   */
  async resumeSequence(projectId: string, sequenceId: string): Promise<{ resumedCount: number }> {
    const result = await this.prisma.sequenceEnrollment.updateMany({
      where: { sequenceId, projectId, exitedAt: null, nextSendAt: null },
      data: { nextSendAt: new Date() },
    });
    return { resumedCount: result.count };
  }
}
