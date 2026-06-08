/**
 * stripe-import.constants.ts
 *
 * Job-name constant and payload type for the StripeImport BullMQ queue.
 *
 * Kept in a separate file (mirroring onboarding-starter.constants.ts) to
 * avoid circular-import issues when both the enqueuer (controller) and the
 * processor import from the same module boundary.
 */

/** BullMQ job name for the Stripe backfill worker. */
export const STRIPE_IMPORT_JOB_NAME = 'stripe-backfill' as const;

/** Shape of the payload enqueued for each Stripe backfill job. */
export interface StripeImportJobPayload {
  jobId: string;
  projectId: string;
}
