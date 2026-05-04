/**
 * reply-draft.schema.spec.ts
 *
 * Schema-level unit tests for feature 10 (reply copilot) additions.
 * Verifies that:
 *   - ReplyIntent has all 8 expected values.
 *   - ReplyDraftStatus has exactly 4 values.
 *   - SuppressionStatus includes user_request_inbound.
 *   - The Prisma client exports the new types (compile-time + runtime).
 *
 * These tests run against the generated Prisma client types only — no DB
 * connection required. Integration tests (DB cascade-delete, XOR constraint)
 * are covered by the int-spec that runs against a live Postgres instance.
 */

import { ReplyIntent, ReplyDraftStatus, SuppressionStatus } from '@prisma/client';

// ---------------------------------------------------------------------------
// ReplyIntent
// ---------------------------------------------------------------------------

describe('ReplyIntent enum', () => {
  const EXPECTED_VALUES: ReplyIntent[] = [
    ReplyIntent.interested,
    ReplyIntent.objection,
    ReplyIntent.question,
    ReplyIntent.meeting_request,
    ReplyIntent.unsubscribe_intent,
    ReplyIntent.support_issue,
    ReplyIntent.out_of_office,
    ReplyIntent.other,
  ];

  it('has exactly 8 values', () => {
    expect(Object.keys(ReplyIntent)).toHaveLength(8);
  });

  it.each(EXPECTED_VALUES)('contains value "%s"', (value) => {
    expect(Object.values(ReplyIntent)).toContain(value);
  });
});

// ---------------------------------------------------------------------------
// ReplyDraftStatus
// ---------------------------------------------------------------------------

describe('ReplyDraftStatus enum', () => {
  const EXPECTED_VALUES: ReplyDraftStatus[] = [
    ReplyDraftStatus.pending,
    ReplyDraftStatus.approved,
    ReplyDraftStatus.skipped,
    ReplyDraftStatus.superseded,
  ];

  it('has exactly 4 values', () => {
    expect(Object.keys(ReplyDraftStatus)).toHaveLength(4);
  });

  it.each(EXPECTED_VALUES)('contains value "%s"', (value) => {
    expect(Object.values(ReplyDraftStatus)).toContain(value);
  });
});

// ---------------------------------------------------------------------------
// SuppressionStatus — must include the new user_request_inbound value
// ---------------------------------------------------------------------------

describe('SuppressionStatus enum', () => {
  it('includes user_request_inbound', () => {
    expect(Object.values(SuppressionStatus)).toContain(SuppressionStatus.user_request_inbound);
  });

  it('still contains original values', () => {
    const originalValues: SuppressionStatus[] = [
      SuppressionStatus.unsubscribe,
      SuppressionStatus.hard_bounce,
      SuppressionStatus.complaint,
      SuppressionStatus.manual,
    ];
    for (const value of originalValues) {
      expect(Object.values(SuppressionStatus)).toContain(value);
    }
  });
});

// ---------------------------------------------------------------------------
// Structural shape — verify Prisma client exports ReplyDraft-related types
// ---------------------------------------------------------------------------

describe('Prisma client exports', () => {
  it('exports ReplyIntent as an object with string values', () => {
    expect(typeof ReplyIntent).toBe('object');
    expect(ReplyIntent).not.toBeNull();
    for (const val of Object.values(ReplyIntent)) {
      expect(typeof val).toBe('string');
    }
  });

  it('exports ReplyDraftStatus as an object with string values', () => {
    expect(typeof ReplyDraftStatus).toBe('object');
    expect(ReplyDraftStatus).not.toBeNull();
    for (const val of Object.values(ReplyDraftStatus)) {
      expect(typeof val).toBe('string');
    }
  });
});
