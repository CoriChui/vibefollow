/**
 * Pure helpers for the CSV import processor.
 *
 * Split out of csv-import.processor.ts so they can be unit-tested
 * without spinning up a NestJS DI container. The processor stays
 * focused on orchestration (transaction boundaries, status flips,
 * cancellation, error aggregation); the row-level transform lives here.
 */

import { DateTime } from 'luxon';
import type { CsvColumnMapping } from '@ai-revenue-manager/shared';

export interface MappedRow {
  user: {
    external_user_id: string;
    email?: string;
    timezone?: string;
    traits: Record<string, string>;
  };
  event: {
    external_user_id: string;
    name: 'user_signed_up';
    timestamp: string;
    properties: { source: 'csv_import' };
  };
}

/**
 * Apply a column mapping to a raw CSV row. Returns null when the row
 * lacks a usable identifier (both `email` and `external_user_id`
 * columns are empty or unmapped) — the caller records this as a row
 * error and continues with the next row.
 */
export function applyMapping(
  mapping: CsvColumnMapping,
  rawRow: Record<string, string>,
): MappedRow | null {
  const get = (header: string | null): string | undefined => {
    if (!header) return undefined;
    const v = rawRow[header];
    if (v === undefined) return undefined;
    const trimmed = v.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  };

  const email = get(mapping.email);
  const externalUserId = get(mapping.external_user_id) ?? email;
  if (!externalUserId) return null;

  const traits: Record<string, string> = {};
  for (const h of mapping.traits) {
    const v = get(h);
    if (v !== undefined) traits[h] = v;
  }

  const firstName = get(mapping.first_name);
  const lastName = get(mapping.last_name);
  if (firstName) traits['first_name'] = firstName;
  if (lastName) traits['last_name'] = lastName;

  const signupAtIso = normalizeSignupAt(get(mapping.signup_at));

  const user: MappedRow['user'] = {
    external_user_id: externalUserId,
    traits,
  };
  if (email) user.email = email;
  const tz = get(mapping.timezone);
  if (tz) user.timezone = tz;

  return {
    user,
    event: {
      external_user_id: externalUserId,
      name: 'user_signed_up',
      timestamp: signupAtIso,
      properties: { source: 'csv_import' },
    },
  };
}

/**
 * Try several common date formats; default to "now" if nothing parses.
 * Luxon-only per project rule (no native Date(string)).
 */
export function normalizeSignupAt(raw: string | undefined): string {
  if (!raw) return DateTime.utc().toISO();
  // Date-only or naive datetime (no offset / Z) — interpret as UTC.
  // Without this branch Luxon falls back to the importing server's local
  // timezone and produces wrong UTC instants for inputs like "2024-06-01".
  const naivePattern = /^\d{4}-\d{2}-\d{2}([T\s]\d{2}:\d{2}(:\d{2}(\.\d+)?)?)?$/;
  if (naivePattern.test(raw)) {
    const dt = DateTime.fromISO(raw, { zone: 'utc' });
    if (dt.isValid) return dt.toUTC().toISO();
  }
  // ISO with explicit offset — honor it.
  let dt = DateTime.fromISO(raw, { setZone: true });
  if (dt.isValid) return dt.toUTC().toISO();
  // Unix epoch seconds (10 digits).
  if (/^\d{10}$/.test(raw)) {
    dt = DateTime.fromSeconds(parseInt(raw, 10), { zone: 'utc' });
    if (dt.isValid) return dt.toUTC().toISO();
  }
  // Common human formats — all anchored to UTC.
  for (const fmt of ['yyyy-MM-dd HH:mm:ss', 'yyyy/MM/dd', 'MM/dd/yyyy', 'dd/MM/yyyy']) {
    dt = DateTime.fromFormat(raw, fmt, { zone: 'utc' });
    if (dt.isValid) return dt.toUTC().toISO();
  }
  return DateTime.utc().toISO();
}

/**
 * Escape a single CSV cell value per RFC 4180:
 *   - empty → empty
 *   - contains comma / quote / newline → wrap in quotes, double internal quotes
 *   - otherwise → as-is
 */
export function csvEscape(s: string): string {
  if (s === '') return '';
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Build an error CSV: the original headers prefixed by four
 * diagnostic columns (_error_row, _error_code, _error_message,
 * _error_field) so the founder can sort/filter and re-import after
 * fixing.
 */
export function buildErrorCsv(
  headers: readonly string[],
  errors: ReadonlyArray<{
    rowNumber: number;
    code: string;
    message: string;
    field: string | null;
    rawRow: Record<string, string>;
  }>,
): Buffer {
  const lines: string[] = [];
  const allHeaders = ['_error_row', '_error_code', '_error_message', '_error_field', ...headers];
  lines.push(allHeaders.map(csvEscape).join(','));
  for (const e of errors) {
    const cells = [
      String(e.rowNumber),
      e.code,
      e.message,
      e.field ?? '',
      ...headers.map((h) => e.rawRow[h] ?? ''),
    ];
    lines.push(cells.map(csvEscape).join(','));
  }
  return Buffer.from(lines.join('\n') + '\n', 'utf-8');
}
