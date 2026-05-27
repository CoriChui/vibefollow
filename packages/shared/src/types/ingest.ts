import { z } from 'zod';

export const TrackedUserUpsertDto = z.object({
  external_user_id: z.string().min(1),
  email: z.string().email().optional(),
  timezone: z.string().optional(),
  traits: z.record(z.string(), z.unknown()).optional(),
});

export type TrackedUserUpsertDto = z.infer<typeof TrackedUserUpsertDto>;

export const EventCreateDto = z.object({
  external_user_id: z.string().min(1),
  name: z.string().min(1).max(64),
  timestamp: z.string().datetime({ offset: true }).optional(),
  properties: z.record(z.string(), z.unknown()).optional(),
});

export type EventCreateDto = z.infer<typeof EventCreateDto>;

export const BatchEventCreateDto = z.object({
  events: z.array(EventCreateDto).max(100),
  /**
   * When true, every TrackedUser touched by this batch gets
   * `suppressTriggersUntil` set to a far-future date — trigger rules
   * (welcome, onboarding_stall, etc.) won't fire for these users
   * until they emit a non-import event later, at which point the
   * watermark dissolves automatically.
   *
   * Intended for "I'm seeding our existing user base into Vibefollow"
   * flows where retroactively firing welcome emails to long-standing
   * customers would be wrong. The CSV import path has the equivalent
   * `fire_welcome_emails: false` flag; this is the API mirror.
   *
   * Default: false (live signups DO fire welcomes — the normal case).
   */
  suppressTriggers: z.boolean().optional().default(false),
});

export type BatchEventCreateDto = z.infer<typeof BatchEventCreateDto>;

// ---------------------------------------------------------------------------
// Bulk endpoints — the technical-founder backfill path. Same shapes as the
// single-record DTOs, wrapped in an array with a 1,000-record cap per call.
// Idempotency is provided by the existing DB-level uniques on TrackedUser
// (project_id + external_user_id) and the events_dedupe_unique partial
// index on Event, so callers can safely retry an entire chunk on a 5xx or
// 429.
// ---------------------------------------------------------------------------

export const BULK_INGEST_MAX_RECORDS = 1000;

export const BulkTrackedUserUpsertDto = z.object({
  users: z.array(TrackedUserUpsertDto).min(1).max(BULK_INGEST_MAX_RECORDS),
  /**
   * Sets `suppressTriggersUntil` on every newly-created TrackedUser in
   * this bulk upsert. Trigger rules won't fire for them until they
   * emit a real (non-import) event later. Matches the CSV import
   * `fire_welcome_emails: false` semantic for the technical-founder
   * backfill path. Default: false.
   */
  suppressTriggers: z.boolean().optional().default(false),
});

export type BulkTrackedUserUpsertDto = z.infer<typeof BulkTrackedUserUpsertDto>;

export const BulkEventCreateDto = z.object({
  events: z.array(EventCreateDto).min(1).max(BULK_INGEST_MAX_RECORDS),
  /** See BatchEventCreateDto.suppressTriggers — same semantic. Default: false. */
  suppressTriggers: z.boolean().optional().default(false),
});

export type BulkEventCreateDto = z.infer<typeof BulkEventCreateDto>;

/**
 * Partial-success envelope returned by both bulk endpoints. Records that
 * pass per-record validation count towards `accepted`; failures populate
 * `errors` with the original array `index` so callers can correlate.
 * Absence of an entry in `errors` means the record was queued.
 *
 * `meta.received` is the total count of records in the request payload;
 * `accepted + rejected === meta.received` is an invariant.
 */
export const BulkIngestResponseDto = z.object({
  data: z.object({
    accepted: z.number().int().nonnegative(),
    rejected: z.number().int().nonnegative(),
    errors: z.array(
      z.object({
        index: z.number().int().nonnegative(),
        code: z.string(),
        message: z.string(),
        field: z.string().optional(),
      }),
    ),
  }),
  meta: z.object({
    received: z.number().int().nonnegative(),
  }),
});

export type BulkIngestResponseDto = z.infer<typeof BulkIngestResponseDto>;
