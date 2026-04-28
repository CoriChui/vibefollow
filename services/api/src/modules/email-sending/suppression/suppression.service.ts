import { Injectable, Logger } from '@nestjs/common';
import { Suppression, SuppressionStatus } from '@prisma/client';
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

  constructor(private readonly repository: SuppressionRepository) {}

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
   * NOTE: status must be a valid SuppressionStatus enum value.
   * Once suppressed, the record is permanent — there is no removal path.
   */
  async suppress(input: SuppressInput): Promise<Suppression> {
    this.logger.log(
      `Suppressing email for projectId=${input.projectId} status=${input.status} source=${input.source ?? 'n/a'}`,
    );
    const { row } = await this.repository.findOrCreate(input);
    return row;
  }
}
