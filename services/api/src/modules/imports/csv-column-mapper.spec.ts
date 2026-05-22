/**
 * Unit tests for the column-mapper.
 *
 * normalizeMapperOutput invariants:
 *   1. Every header ends up in EXACTLY one place — a canonical field
 *      OR the traits array, never both, never neither.
 *   2. Canonical fields whose suggested header isn't in the actual
 *      CSV header list silently fall to null.
 *   3. Unknown headers proposed by the model land in traits if real.
 *   4. Headers the model "forgot" still flow into traits — nothing
 *      silently drops.
 *
 * suggest() tests use a mocked Anthropic client so we don't hit the
 * network. The point is to verify the response-block parsing + the
 * "no tool_use block" fallback path.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { ANTHROPIC_CLIENT } from '../ai-engine/anthropic.provider.js';
import { CsvColumnMapperService, normalizeMapperOutput } from './csv-column-mapper.service.js';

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

describe('CsvColumnMapperService.suggest', () => {
  let service: CsvColumnMapperService;
  let anthropic: { messages: { create: jest.Mock } };

  beforeEach(async () => {
    anthropic = { messages: { create: jest.fn() } };
    const module: TestingModule = await Test.createTestingModule({
      providers: [CsvColumnMapperService, { provide: ANTHROPIC_CLIENT, useValue: anthropic }],
    }).compile();
    service = module.get(CsvColumnMapperService);
  });

  it('parses the tool_use block into a clean mapping', async () => {
    anthropic.messages.create.mockResolvedValueOnce({
      content: [
        {
          type: 'tool_use',
          name: 'propose_csv_mapping',
          input: {
            email: 'Email Address',
            external_user_id: 'User ID',
            signup_at: 'Created',
            timezone: null,
            first_name: null,
            last_name: null,
            traits: ['Plan'],
          },
        },
      ],
    });

    const result = await service.suggest(
      ['Email Address', 'User ID', 'Created', 'Plan'],
      [['a@b.com', 'u1', '2024-01-15', 'pro']],
    );
    expect(result.email).toBe('Email Address');
    expect(result.external_user_id).toBe('User ID');
    expect(result.signup_at).toBe('Created');
    expect(result.traits).toContain('Plan');
  });

  it('throws when the response contains no tool_use block', async () => {
    anthropic.messages.create.mockResolvedValueOnce({ content: [] });
    await expect(service.suggest(['Email'], [['a@b.com']])).rejects.toThrow(/no tool_use block/i);
  });

  it('sends an empty-rows hint when sampleRows is empty', async () => {
    anthropic.messages.create.mockResolvedValueOnce({
      content: [
        {
          type: 'tool_use',
          name: 'propose_csv_mapping',
          input: {
            email: 'Email',
            external_user_id: null,
            signup_at: null,
            timezone: null,
            first_name: null,
            last_name: null,
            traits: [],
          },
        },
      ],
    });
    await service.suggest(['Email'], []);
    const call = anthropic.messages.create.mock.calls[0] as [
      { messages: Array<{ content: string }> },
    ];
    expect(call[0].messages[0].content).toContain('header-only CSV');
  });
});
