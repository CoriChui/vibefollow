/**
 * Unit tests for the pure row-transform helpers.
 *
 * These exercise the contract the CSV import processor depends on:
 *
 *   - applyMapping returns null when the row has no usable identifier
 *   - applyMapping prefers external_user_id over email
 *   - first_name/last_name fold into traits (we don't have first-class columns)
 *   - normalizeSignupAt handles common date formats and falls back to "now"
 *   - csvEscape wraps cells with commas/quotes/newlines per RFC 4180
 *   - buildErrorCsv prepends diagnostic columns + preserves original headers
 */

import { applyMapping, buildErrorCsv, csvEscape, normalizeSignupAt } from './csv-row-transform.js';
import type { CsvColumnMapping } from '@ai-revenue-manager/shared';

function mapping(overrides: Partial<CsvColumnMapping> = {}): CsvColumnMapping {
  return {
    email: 'Email',
    external_user_id: 'User ID',
    signup_at: 'Created',
    timezone: null,
    first_name: 'First',
    last_name: 'Last',
    traits: ['Plan'],
    ...overrides,
  };
}

describe('applyMapping', () => {
  it('returns null when both email and external_user_id are unmapped', () => {
    const result = applyMapping(mapping({ email: null, external_user_id: null }), { Plan: 'free' });
    expect(result).toBeNull();
  });

  it('returns null when mapped identifier columns are present but empty', () => {
    const result = applyMapping(mapping(), {
      Email: '   ',
      'User ID': '',
      Created: '',
      First: '',
      Last: '',
      Plan: '',
    });
    expect(result).toBeNull();
  });

  it('falls back to email when external_user_id column is empty', () => {
    const result = applyMapping(mapping(), {
      Email: 'a@example.com',
      'User ID': '',
      Created: '2024-01-15T12:00:00Z',
      First: 'Ada',
      Last: 'Lovelace',
      Plan: 'pro',
    });
    expect(result).not.toBeNull();
    expect(result!.user.external_user_id).toBe('a@example.com');
    expect(result!.user.email).toBe('a@example.com');
  });

  it('prefers external_user_id over email when both present', () => {
    const result = applyMapping(mapping(), {
      Email: 'a@example.com',
      'User ID': 'usr_123',
      Created: '2024-01-15T12:00:00Z',
      First: '',
      Last: '',
      Plan: '',
    });
    expect(result!.user.external_user_id).toBe('usr_123');
    expect(result!.user.email).toBe('a@example.com');
  });

  it('folds first_name/last_name + extra traits into the traits object', () => {
    const result = applyMapping(mapping({ traits: ['Plan', 'Country'] }), {
      Email: 'a@example.com',
      'User ID': 'u1',
      Created: '',
      First: 'Ada',
      Last: 'Lovelace',
      Plan: 'pro',
      Country: 'UK',
    });
    expect(result!.user.traits).toEqual({
      Plan: 'pro',
      Country: 'UK',
      first_name: 'Ada',
      last_name: 'Lovelace',
    });
  });

  it('emits the synthetic user_signed_up event with the mapped signup_at timestamp', () => {
    const result = applyMapping(mapping(), {
      Email: 'a@example.com',
      'User ID': 'u1',
      Created: '2024-01-15T12:00:00+05:00',
      First: '',
      Last: '',
      Plan: '',
    });
    expect(result!.event.name).toBe('user_signed_up');
    expect(result!.event.properties.source).toBe('csv_import');
    // Original was +05:00 → expect UTC normalization to 07:00.
    expect(result!.event.timestamp).toBe('2024-01-15T07:00:00.000Z');
  });

  it('emits a fresh now-timestamp when signup_at is unparseable', () => {
    const before = Date.now();
    const result = applyMapping(mapping(), {
      Email: 'a@example.com',
      'User ID': 'u1',
      Created: 'definitely-not-a-date',
      First: '',
      Last: '',
      Plan: '',
    });
    const after = Date.now();
    const t = new Date(result!.event.timestamp).getTime();
    expect(t).toBeGreaterThanOrEqual(before);
    expect(t).toBeLessThanOrEqual(after);
  });

  it('omits email/timezone keys from user when those columns are empty', () => {
    const result = applyMapping(mapping({ email: null, timezone: 'TZ' }), {
      'User ID': 'u1',
      Created: '2024-01-15',
      First: '',
      Last: '',
      Plan: '',
      TZ: '',
    });
    expect(result!.user.external_user_id).toBe('u1');
    expect(result!.user.email).toBeUndefined();
    expect(result!.user.timezone).toBeUndefined();
  });
});

describe('normalizeSignupAt', () => {
  it('round-trips ISO with offset to UTC ISO', () => {
    expect(normalizeSignupAt('2024-06-01T15:30:00-04:00')).toBe('2024-06-01T19:30:00.000Z');
  });

  it('accepts date-only ISO (treated as UTC midnight)', () => {
    expect(normalizeSignupAt('2024-06-01')).toBe('2024-06-01T00:00:00.000Z');
  });

  it('accepts Unix epoch seconds (10 digits)', () => {
    expect(normalizeSignupAt('1704067200')).toBe('2024-01-01T00:00:00.000Z');
  });

  it('accepts "yyyy-MM-dd HH:mm:ss" SQL-like format', () => {
    expect(normalizeSignupAt('2024-01-15 12:00:00')).toBe('2024-01-15T12:00:00.000Z');
  });

  it('accepts "MM/dd/yyyy" US-style', () => {
    expect(normalizeSignupAt('01/15/2024')).toBe('2024-01-15T00:00:00.000Z');
  });

  it('falls back to "now" for completely unparseable input', () => {
    const before = Date.now();
    const out = normalizeSignupAt('not-a-date');
    const after = Date.now();
    const t = new Date(out).getTime();
    expect(t).toBeGreaterThanOrEqual(before);
    expect(t).toBeLessThanOrEqual(after);
  });

  it('falls back to "now" when input is undefined', () => {
    const before = Date.now();
    const out = normalizeSignupAt(undefined);
    const after = Date.now();
    const t = new Date(out).getTime();
    expect(t).toBeGreaterThanOrEqual(before);
    expect(t).toBeLessThanOrEqual(after);
  });
});

describe('csvEscape', () => {
  it('returns empty for empty', () => {
    expect(csvEscape('')).toBe('');
  });

  it('passes through cells with no special chars', () => {
    expect(csvEscape('hello')).toBe('hello');
  });

  it('wraps cells containing a comma', () => {
    expect(csvEscape('a,b')).toBe('"a,b"');
  });

  it('escapes embedded quotes by doubling', () => {
    expect(csvEscape('she said "hi"')).toBe('"she said ""hi"""');
  });

  it('wraps cells with newlines', () => {
    expect(csvEscape('line1\nline2')).toBe('"line1\nline2"');
  });
});

describe('buildErrorCsv', () => {
  it('prepends diagnostic columns + preserves original headers', () => {
    const csv = buildErrorCsv(
      ['Email', 'User ID', 'Created'],
      [
        {
          rowNumber: 3,
          code: 'validation',
          message: 'Invalid email',
          field: 'email',
          rawRow: { Email: 'bad', 'User ID': 'u1', Created: '2024-01-15' },
        },
      ],
    );
    const text = csv.toString('utf-8');
    const [header, dataRow] = text.trim().split('\n');
    expect(header).toBe('_error_row,_error_code,_error_message,_error_field,Email,User ID,Created');
    expect(dataRow).toBe('3,validation,Invalid email,email,bad,u1,2024-01-15');
  });

  it('escapes cells with commas in the error message', () => {
    const csv = buildErrorCsv(
      ['Email'],
      [
        {
          rowNumber: 2,
          code: 'parse_error',
          message: 'unexpected token, line 5',
          field: null,
          rawRow: { Email: 'a@b.com' },
        },
      ],
    );
    const text = csv.toString('utf-8');
    expect(text).toContain('"unexpected token, line 5"');
  });
});
