/**
 * Unit tests for the column-mapper's normalize-output logic.
 *
 * Critical invariants:
 *   1. Every header ends up in EXACTLY one place — a canonical field
 *      OR the traits array, never both, never neither.
 *   2. Canonical fields whose suggested header isn't in the actual
 *      CSV header list silently fall to null.
 *   3. Unknown headers proposed by the model land in traits if real.
 *   4. Headers the model "forgot" still flow into traits — nothing
 *      silently drops.
 */

import { normalizeMapperOutput } from './csv-column-mapper.service.js';

const HEADERS = ['Email', 'User ID', 'Created', 'Plan', 'Country'];

describe('normalizeMapperOutput', () => {
  it('happy path — maps all canonical fields, leaves extras in traits', () => {
    const result = normalizeMapperOutput(
      {
        email: 'Email',
        external_user_id: 'User ID',
        signup_at: 'Created',
        timezone: null,
        first_name: null,
        last_name: null,
        traits: ['Plan', 'Country'],
      },
      HEADERS,
    );
    expect(result.email).toBe('Email');
    expect(result.external_user_id).toBe('User ID');
    expect(result.signup_at).toBe('Created');
    expect(result.timezone).toBeNull();
    expect(result.traits.sort()).toEqual(['Country', 'Plan']);
  });

  it('drops a canonical mapping to a header that does not exist', () => {
    const result = normalizeMapperOutput(
      {
        email: 'EMAIL_ADDRESS_NOT_IN_CSV',
        external_user_id: 'User ID',
        signup_at: null,
        timezone: null,
        first_name: null,
        last_name: null,
        traits: [],
      },
      HEADERS,
    );
    expect(result.email).toBeNull();
    // All unmapped real headers cascade into traits.
    expect(result.traits.sort()).toEqual(['Country', 'Created', 'Email', 'Plan']);
  });

  it('auto-adds unmapped real headers to traits even if model forgot them', () => {
    const result = normalizeMapperOutput(
      {
        email: 'Email',
        external_user_id: 'User ID',
        signup_at: 'Created',
        timezone: null,
        first_name: null,
        last_name: null,
        // Model omitted "Plan" and "Country" from traits entirely.
        traits: [],
      },
      HEADERS,
    );
    expect(result.traits.sort()).toEqual(['Country', 'Plan']);
  });

  it('never lists a header in both a canonical field AND traits', () => {
    // Adversarial: model puts "Email" in BOTH email and traits.
    const result = normalizeMapperOutput(
      {
        email: 'Email',
        external_user_id: null,
        signup_at: null,
        timezone: null,
        first_name: null,
        last_name: null,
        traits: ['Email', 'Plan'],
      },
      HEADERS,
    );
    expect(result.email).toBe('Email');
    expect(result.traits).not.toContain('Email');
    expect(result.traits.sort()).toEqual(['Country', 'Created', 'Plan', 'User ID']);
  });

  it('drops phantom headers from traits', () => {
    const result = normalizeMapperOutput(
      {
        email: 'Email',
        external_user_id: null,
        signup_at: null,
        timezone: null,
        first_name: null,
        last_name: null,
        traits: ['NotAColumn', 'Plan'],
      },
      HEADERS,
    );
    expect(result.traits).not.toContain('NotAColumn');
    expect(result.traits).toContain('Plan');
  });

  it('tolerates totally malformed input (returns blank canonical fields)', () => {
    const result = normalizeMapperOutput(null, HEADERS);
    expect(result.email).toBeNull();
    expect(result.external_user_id).toBeNull();
    expect(result.signup_at).toBeNull();
    expect(result.timezone).toBeNull();
    expect(result.first_name).toBeNull();
    expect(result.last_name).toBeNull();
    // Nothing was claimed; all headers go to traits.
    expect(result.traits.sort()).toEqual([...HEADERS].sort());
  });

  it('every header lands in exactly one place — invariant check', () => {
    const result = normalizeMapperOutput(
      {
        email: 'Email',
        external_user_id: 'User ID',
        signup_at: 'Created',
        timezone: null,
        first_name: null,
        last_name: null,
        traits: ['Plan'],
      },
      HEADERS,
    );
    const canonicalAssigned = [
      result.email,
      result.external_user_id,
      result.signup_at,
      result.timezone,
      result.first_name,
      result.last_name,
    ].filter((v): v is string => v !== null);
    const everyHeader = new Set([...canonicalAssigned, ...result.traits]);
    // 1) all 5 real headers represented
    expect([...everyHeader].sort()).toEqual([...HEADERS].sort());
    // 2) no header in both
    const overlap = canonicalAssigned.filter((h) => result.traits.includes(h));
    expect(overlap).toEqual([]);
  });
});
