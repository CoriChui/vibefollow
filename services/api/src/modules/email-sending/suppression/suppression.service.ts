import { Injectable, Logger } from '@nestjs/common';
import { Suppression, SuppressionStatus } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service.js';
import { SuppressionRepository } from './suppression.repository.js';

export interface SuppressInput {
  projectId: string;
  email: string;
  status: SuppressionStatus;
  source?: string;
  reason?: string | null;
}

@Injectable()
export class SuppressionService {
  private readonly logger = new Logger(SuppressionService.name);

  constructor(
    private readonly repository: SuppressionRepository,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Returns true if the given email is suppressed for the project.
   * Email comparison is case-insensitive (lowercased before lookup).
   */
  async isSuppressed(projectId: string, email: string): Promise<boolean> {
    const row = await this.repository.findByProjectAndEmail(projectId, email.toLowerCase());
    return row !== null;
  }

  /**
   * Adds an email to the suppression list. Idempotent — if the row already
   * exists (unique constraint on projectId + emailLower), the existing row
   * is returned rather than throwing.
   *
   * Side effect: when the suppression is the result of an explicit user action
   * (`unsubscribe` or `spam` complaint), the matching TrackedUser's
   * `lifecycle_stage` is set to `unsubscribed` so the do-not-send gate's
   * stage check is meaningful and downstream rules can filter on the stage.
   * Hard bounces are NOT promoted to `unsubscribed` — a bounce indicates an
   * unreachable mailbox, not an opt-out, and the user might still subscribe
   * from a different address.
   *
   * NOTE: status must be a valid SuppressionStatus enum value.
   * Once suppressed, the record is permanent — there is no removal path.
   */
  async suppress(input: SuppressInput): Promise<Suppression> {
    this.logger.log(
      `Suppressing email for projectId=${input.projectId} status=${input.status} source=${input.source ?? 'n/a'}`,
    );
    const { row } = await this.repository.findOrCreate(input);

    if (
      input.status === SuppressionStatus.unsubscribe ||
      input.status === SuppressionStatus.complaint
    ) {
      const updated = await this.prisma.trackedUser.updateMany({
        where: {
          projectId: input.projectId,
          email: { equals: input.email, mode: 'insensitive' },
          // Don't downgrade users who are already in a stricter / terminal state.
          lifecycleStage: { not: 'unsubscribed' },
        },
        data: { lifecycleStage: 'unsubscribed' },
      });
      if (updated.count > 0) {
        this.logger.log(
          `Lifecycle promoted to unsubscribed for ${updated.count} user(s) email=${input.email} projectId=${input.projectId}`,
        );
      }
    }

    return row;
  }
}
