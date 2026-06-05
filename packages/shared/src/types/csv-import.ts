/**
 * Shared types for the CSV-import feature.
 *
 * The dashboard founder uploads a `.csv` of users; the backend parses
 * the header row, asks Claude Haiku to map each header onto our canonical
 * field set, the founder reviews and confirms the mapping, the backend
 * runs the import in a BullMQ worker. These types are shared so the
 * frontend wizard and the backend module agree on the wire format.
 *
 * Note: only `csv_users` is supported in this PR. Future CSV kinds
 * (events.csv, suppressions.csv) can extend `ImportJobKind` without
 * a breaking change.
 */

import { z } from 'zod';

// ---------------------------------------------------------------------------
// Canonical fields
// ---------------------------------------------------------------------------

/**
 * The fixed canonical fields a CSV column can map onto. Anything that
 * doesn't fit here lands in `TrackedUser.traits` as a JSON blob — that's
 * the `traits` overflow. The set is intentionally tight so:
 *   - validation per row is deterministic
 *   - the AI mapper has a constrained vocabulary
 *   - founders never have to register schema upfront
 */
export const CSV_CANONICAL_FIELDS = [
  'email',
  'external_user_id',
  'signup_at',
  'timezone',
  'first_name',
  'last_name',
] as const;

export type CsvCanonicalField = (typeof CSV_CANONICAL_FIELDS)[number];

// ---------------------------------------------------------------------------
// Column mapping shape
// ---------------------------------------------------------------------------

/**
 * Wire shape for both the AI-suggested mapping and the founder-confirmed
 * mapping. Each canonical field maps to either:
 *   - a CSV header name (string) — meaning "this column carries that field"
 *   - null                       — meaning "we couldn't find / want this in this CSV"
 *
 * `traits` is a list of CSV headers that should be folded into
 * `TrackedUser.traits` as a JSON object during ingest.
 */
export const CsvColumnMapping = z.object({
  email: z.string().nullable(),
  external_user_id: z.string().nullable(),
  signup_at: z.string().nullable(),
  timezone: z.string().nullable(),
  first_name: z.string().nullable(),
  last_name: z.string().nullable(),
  traits: z.array(z.string()).default([]),
});

export type CsvColumnMapping = z.infer<typeof CsvColumnMapping>;

// ---------------------------------------------------------------------------
// Job status — mirrors the Prisma enum 1:1 so the frontend can render
// progress / completion / cancellation states without crossing into
// service-internal vocab.
// ---------------------------------------------------------------------------

export const CsvImportJobStatus = z.enum([
  'queued',
  'parsing',
  'mapping_pending',
  'importing',
  'completed',
  'failed',
  'cancelled',
]);

export type CsvImportJobStatus = z.infer<typeof CsvImportJobStatus>;

// ---------------------------------------------------------------------------
// Response envelopes (kept narrow — no kitchen-sink "Job + Blob + Errors"
// payload; the frontend pulls errors via the dedicated download endpoint).
// ---------------------------------------------------------------------------

export const CsvImportJobDto = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid(),
  status: CsvImportJobStatus,
  filename: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  detectedHeaders: z.array(z.string()),
  aiMapping: CsvColumnMapping.nullable(),
  columnMapping: CsvColumnMapping.nullable(),
  fireWelcomeEmails: z.boolean(),
  rowsTotal: z.number().int().nonnegative(),
  rowsCreated: z.number().int().nonnegative(),
  rowsUpdated: z.number().int().nonnegative(),
  rowsSkipped: z.number().int().nonnegative(),
  rowsErrored: z.number().int().nonnegative(),
  startedAt: z.string().datetime({ offset: true }).nullable(),
  finishedAt: z.string().datetime({ offset: true }).nullable(),
  errorMessage: z.string().nullable(),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
});

export type CsvImportJobDto = z.infer<typeof CsvImportJobDto>;

// ---------------------------------------------------------------------------
// Preview payload — first ~10 rows post-parse, used by the mapping screen
// to render a live table that updates as the founder tweaks the mapping.
// ---------------------------------------------------------------------------

export const CsvImportPreviewDto = z.object({
  headers: z.array(z.string()),
  /// Up to 10 rows; each is a header→value map. Values are strings
  /// (we don't coerce on preview — coercion happens in the processor
  /// against the confirmed mapping).
  rows: z.array(z.record(z.string(), z.string())),
});

export type CsvImportPreviewDto = z.infer<typeof CsvImportPreviewDto>;

// ---------------------------------------------------------------------------
// Confirm-import request — founder approves the (possibly edited) mapping
// and flips the job from `mapping_pending` to `queued`.
// ---------------------------------------------------------------------------

export const CsvImportConfirmDto = z.object({
  columnMapping: CsvColumnMapping,
  /// When false (default), imported rows are created with
  /// `welcome_suppressed = true`: they still receive every other
  /// lifecycle email (onboarding_stall, trial_urgency, payment_failed, …)
  /// but the welcome rule skips them — so a 5,000-row import of an
  /// existing list doesn't blast welcome emails by accident. When true,
  /// imported users are treated like fresh signups and can be welcomed.
  fireWelcomeEmails: z.boolean().default(false),
});

export type CsvImportConfirmDto = z.infer<typeof CsvImportConfirmDto>;

// ---------------------------------------------------------------------------
// Per-row error — surfaced when the founder pages through error details
// or downloads the error CSV.
// ---------------------------------------------------------------------------

export const CsvImportRowErrorDto = z.object({
  rowNumber: z.number().int().positive(),
  code: z.string(),
  message: z.string(),
  field: z.string().nullable(),
  rawRow: z.record(z.string(), z.string()),
});

export type CsvImportRowErrorDto = z.infer<typeof CsvImportRowErrorDto>;

// ---------------------------------------------------------------------------
// Limits — shared between server enforcement and frontend pre-flight
// checks (dropzone size cap, batch caps).
// ---------------------------------------------------------------------------

export const CSV_IMPORT_LIMITS = {
  /// Hard cap on uploaded CSV size. Postgres BYTEA can hold much more,
  /// but the parsing memory footprint and the founder-experience signal
  /// "your CSV is too big — go through bulk endpoints" land here.
  maxFileBytes: 50 * 1024 * 1024,
  /// Hard cap on parsed row count. A CSV with more rows fails after
  /// the row counter passes this threshold.
  maxRows: 250_000,
} as const;
