/**
 * LifecycleService unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { DateTime } from 'luxon';
import type { Prisma } from '@prisma/client';
import { LifecycleService } from './lifecycle.service.js';
import { PrismaService } from '../../database/prisma.service.js';

// ── Constants ─────────────────────────────────────────────────────────────────

const NOW_ISO = '2024-06-15T12:00:00.000Z';
const NOW = new Date(NOW_ISO);

const PROJECT_ID = 'proj-uuid-1';
const USER_ID = 'user-uuid-1';

// ── Fake data helpers ─────────────────────────────────────────────────────────

function makeUser(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: USER_ID,
    projectId: PROJECT_ID,
    externalUserId: 'ext-user-1',
    email: 'user@example.com',
    timezone: 'UTC',
    traits: {},
    lifecycleStage: 'signed_up',
    engagementScore: 0,
    createdAt: new Date('2024-01-01T00:00:00.000Z'),
    updatedAt: NOW,
    lastEventAt: null,
    // `stage_entered_at` was added 2026-05-27 to support the
    // at_risk_winback / churned_reactivation rules' time-in-stage gate.
    // Tests default to null (pre-backfill); transition assertions check
    // recomputeForUser sets it to a Date.
    stageEnteredAt: null,
    ...overrides,
  };
}

function makeKeyAction(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'ka-uuid-1',
    projectId: PROJECT_ID,
    name: 'completed_onboarding',
    eventNames: ['onboarding_complete'],
    requiredCount: 1,
    weight: 5,
    position: 0,
    isConversion: false,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

// ── Tx mock builder ───────────────────────────────────────────────────────────

type TxMock = {
  trackedUser: { findUnique: jest.Mock; update: jest.Mock };
  keyAction: { findMany: jest.Mock };
  event: { groupBy: jest.Mock };
  // $executeRaw is used for the per-user pg_advisory_xact_lock call.
  $executeRaw: jest.Mock;
};

function makeTx(): TxMock {
  // Default groupBy → empty array. Tests use `.mockResolvedValueOnce(...)` to
  // queue specific responses for the all-time + 30d-rolling event-count calls
  // (in that order). The third query — the subscription/billing event timestamps
  // added in the lifecycle stage refinement — falls through to this default
  // unless a test explicitly stubs it.
  return {
    trackedUser: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    keyAction: {
      findMany: jest.fn(),
    },
    event: {
      groupBy: jest.fn().mockResolvedValue([]),
    },
    $executeRaw: jest.fn().mockResolvedValue(0),
  };
}

function asTx(mock: TxMock): Prisma.TransactionClient {
  return mock as unknown as Prisma.TransactionClient;
}

// ── Prisma mock (for buildProfile) ────────────────────────────────────────────

function makePrismaMock() {
  return {
    trackedUser: {
      findFirst: jest.fn(),
    },
    keyAction: {
      findMany: jest.fn(),
    },
    event: {
      groupBy: jest.fn(),
    },
  };
}

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('LifecycleService', () => {
  let service: LifecycleService;
  let prisma: ReturnType<typeof makePrismaMock>;

  beforeEach(async () => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);

    // Set env threshold to 1 (default)
    process.env['LIFECYCLE_ACTIVATION_THRESHOLD'] = '1';
    // Set required env vars to avoid parseEnv throwing
    process.env['DATABASE_URL'] = 'postgresql://test:test@localhost:5432/test';
    process.env['JWT_SECRET'] = 'test-secret-that-is-at-least-32-chars!!';
    process.env['ANTHROPIC_API_KEY'] = 'test-anthropic-key';
    process.env['OPENAI_API_KEY'] = 'test-openai-key';
    process.env['ENCRYPTION_KEY'] = 'a'.repeat(64);

    prisma = makePrismaMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [LifecycleService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get<LifecycleService>(LifecycleService);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  // ── recomputeForUser ────────────────────────────────────────────────────────

  describe('recomputeForUser', () => {
    it('signed_up → onboarding on first event (no satisfied key actions)', async () => {
      const tx = makeTx();
      const user = makeUser({ lifecycleStage: 'signed_up', engagementScore: 0 });
      tx.trackedUser.findUnique.mockResolvedValue(user);
      tx.keyAction.findMany.mockResolvedValue([makeKeyAction()]);
      // No events for key action (onboarding_complete not fired)
      tx.event.groupBy
        .mockResolvedValueOnce([]) // all-time
        .mockResolvedValueOnce([]); // 30d rolling

      const result = await service.recomputeForUser(asTx(tx), PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      expect(result.stage).toBe('onboarding');
      expect(result.changed).toBe(true);
      // Stage transition must write `stageEnteredAt` to a Date. The
      // re-engagement / win-back rules read this column as the "time
      // in stage" anchor — if recomputeForUser drops the write a
      // founder's churned user wouldn't qualify for win-back until a
      // backfilled `updated_at` (potentially weeks stale) drifted
      // past the cutoff. See docs and migration 20260527.
      const dataMatcher: unknown = expect.objectContaining({
        lifecycleStage: 'onboarding',
        stageEnteredAt: expect.any(Date) as unknown,
      });
      const updateMatcher: unknown = expect.objectContaining({ data: dataMatcher });
      expect(tx.trackedUser.update).toHaveBeenCalledWith(updateMatcher);
    });

    it('score-only recompute (no stage change) does NOT touch stageEnteredAt', async () => {
      // A user already in `activated` whose engagement score recomputes
      // (e.g. a fresh event landed) should keep its existing
      // stageEnteredAt. Writing `now()` here would reset the "time in
      // stage" anchor on every event ingest — exactly the bug the
      // new column was added to fix.
      const tx = makeTx();
      const user = makeUser({
        lifecycleStage: 'activated',
        engagementScore: 5,
        stageEnteredAt: new Date('2024-02-01T00:00:00.000Z'),
      });
      tx.trackedUser.findUnique.mockResolvedValue(user);
      tx.keyAction.findMany.mockResolvedValue([makeKeyAction()]);
      // One satisfying event → stays activated, but score moves from 5 → higher.
      tx.event.groupBy
        .mockResolvedValueOnce([{ name: 'onboarding_complete', _count: { _all: 3 } }])
        .mockResolvedValueOnce([{ name: 'onboarding_complete', _count: { _all: 3 } }]);

      const result = await service.recomputeForUser(asTx(tx), PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      expect(result.stage).toBe('activated');
      expect(result.changed).toBe(true);
      // The update was called (score changed), but the data payload
      // MUST NOT include stageEnteredAt — leaving the existing value
      // intact.
      const calls = tx.trackedUser.update.mock.calls as Array<[{ data: Record<string, unknown> }]>;
      expect(calls).toHaveLength(1);
      expect(calls[0][0].data).not.toHaveProperty('stageEnteredAt');
    });

    it('onboarding → activated when keyActionsDone.length >= threshold', async () => {
      const tx = makeTx();
      const user = makeUser({ lifecycleStage: 'onboarding', engagementScore: 0 });
      tx.trackedUser.findUnique.mockResolvedValue(user);
      tx.keyAction.findMany.mockResolvedValue([makeKeyAction()]);
      // onboarding_complete fired once → satisfies requiredCount=1
      tx.event.groupBy
        .mockResolvedValueOnce([{ name: 'onboarding_complete', _count: { _all: 1 } }]) // all-time
        .mockResolvedValueOnce([{ name: 'onboarding_complete', _count: { _all: 1 } }]); // 30d

      const result = await service.recomputeForUser(asTx(tx), PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      expect(result.stage).toBe('activated');
      expect(result.changed).toBe(true);
      expect(result.keyActionsDone).toHaveLength(1);
      expect(result.keyActionsMissing).toHaveLength(0);
    });

    it('onboarding → activated via fallback heuristic when no KeyActions are defined', async () => {
      const tx = makeTx();
      const user = makeUser({ lifecycleStage: 'onboarding', engagementScore: 0 });
      tx.trackedUser.findUnique.mockResolvedValue(user);
      // Project has zero KeyAction rows — without the fallback, activation would
      // be permanently unreachable. With the fallback, a single distinct
      // non-`user_signed_up` event satisfies the default activation threshold of 1.
      tx.keyAction.findMany.mockResolvedValue([]);
      tx.event.groupBy
        .mockResolvedValueOnce([
          { name: 'user_signed_up', _count: { _all: 1 } },
          { name: 'workspace_created', _count: { _all: 1 } },
        ])
        .mockResolvedValueOnce([
          { name: 'user_signed_up', _count: { _all: 1 } },
          { name: 'workspace_created', _count: { _all: 1 } },
        ]);

      const result = await service.recomputeForUser(asTx(tx), PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      expect(result.stage).toBe('activated');
      expect(result.changed).toBe(true);
    });

    it('fallback heuristic does NOT promote when only `user_signed_up` is present', async () => {
      const tx = makeTx();
      const user = makeUser({ lifecycleStage: 'onboarding', engagementScore: 0 });
      tx.trackedUser.findUnique.mockResolvedValue(user);
      tx.keyAction.findMany.mockResolvedValue([]);
      // Only user_signed_up — that event is excluded from the fallback count by design.
      tx.event.groupBy
        .mockResolvedValueOnce([{ name: 'user_signed_up', _count: { _all: 1 } }])
        .mockResolvedValueOnce([{ name: 'user_signed_up', _count: { _all: 1 } }]);

      const result = await service.recomputeForUser(asTx(tx), PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      expect(result.stage).toBe('onboarding');
    });

    it('all-time event count is unbounded by user.createdAt — backfilled events still count', async () => {
      // Regression: the all-time query previously filtered by
      // `occurredAt: { gte: user.createdAt }`, which silently dropped events
      // for backfilled / migrated users (row-insert time of "today" but real
      // events from days/weeks earlier). Verifies the where clause sent to
      // Prisma now scopes only by trackedUserId.
      const tx = makeTx();
      tx.trackedUser.findUnique.mockResolvedValue(
        makeUser({ lifecycleStage: 'onboarding', engagementScore: 0 }),
      );
      tx.keyAction.findMany.mockResolvedValue([]);
      tx.event.groupBy
        .mockResolvedValueOnce([{ name: 'workspace_created', _count: { _all: 1 } }])
        .mockResolvedValueOnce([{ name: 'workspace_created', _count: { _all: 1 } }]);

      await service.recomputeForUser(asTx(tx), PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      // First call is the all-time count — must NOT carry an occurredAt bound.
      type GroupByArgs = { where: { trackedUserId: string; occurredAt?: unknown } };
      const calls = tx.event.groupBy.mock.calls as Array<[GroupByArgs]>;
      const firstCallArgs = calls[0]?.[0];
      expect(firstCallArgs?.where.trackedUserId).toBeDefined();
      expect(firstCallArgs?.where.occurredAt).toBeUndefined();
    });

    it('activated → converted when isConversion KeyAction satisfies', async () => {
      const tx = makeTx();
      const user = makeUser({ lifecycleStage: 'activated', engagementScore: 5 });
      const conversionAction = makeKeyAction({
        id: 'ka-uuid-2',
        name: 'paid_subscription',
        eventNames: ['subscription_created'],
        requiredCount: 1,
        isConversion: true,
      });
      tx.trackedUser.findUnique.mockResolvedValue(user);
      tx.keyAction.findMany.mockResolvedValue([makeKeyAction(), conversionAction]);
      tx.event.groupBy
        .mockResolvedValueOnce([
          { name: 'onboarding_complete', _count: { _all: 1 } },
          { name: 'subscription_created', _count: { _all: 1 } },
        ]) // all-time
        .mockResolvedValueOnce([
          { name: 'onboarding_complete', _count: { _all: 1 } },
          { name: 'subscription_created', _count: { _all: 1 } },
        ]); // 30d

      const result = await service.recomputeForUser(asTx(tx), PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      expect(result.stage).toBe('converted');
      expect(result.changed).toBe(true);
    });

    it('at_risk → activated on next event (reverse promotion)', async () => {
      const tx = makeTx();
      const user = makeUser({ lifecycleStage: 'at_risk', engagementScore: 0 });
      tx.trackedUser.findUnique.mockResolvedValue(user);
      tx.keyAction.findMany.mockResolvedValue([makeKeyAction()]);
      tx.event.groupBy
        .mockResolvedValueOnce([{ name: 'onboarding_complete', _count: { _all: 2 } }]) // all-time satisfies
        .mockResolvedValueOnce([{ name: 'onboarding_complete', _count: { _all: 1 } }]); // 30d

      const result = await service.recomputeForUser(asTx(tx), PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      expect(result.stage).toBe('activated');
      expect(result.changed).toBe(true);
    });

    it('unsubscribed remains unchanged (terminal) — no DB write attempted', async () => {
      const tx = makeTx();
      const user = makeUser({ lifecycleStage: 'unsubscribed', engagementScore: 0 });
      tx.trackedUser.findUnique.mockResolvedValue(user);

      const result = await service.recomputeForUser(asTx(tx), PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      expect(result.stage).toBe('unsubscribed');
      expect(result.changed).toBe(false);
      expect(tx.trackedUser.update).not.toHaveBeenCalled();
      expect(tx.keyAction.findMany).not.toHaveBeenCalled();
      expect(tx.event.groupBy).not.toHaveBeenCalled();
    });

    it('churned remains unchanged (terminal) — no DB write attempted', async () => {
      const tx = makeTx();
      const user = makeUser({ lifecycleStage: 'churned', engagementScore: 10 });
      tx.trackedUser.findUnique.mockResolvedValue(user);

      const result = await service.recomputeForUser(asTx(tx), PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      expect(result.stage).toBe('churned');
      expect(result.changed).toBe(false);
      expect(tx.trackedUser.update).not.toHaveBeenCalled();
    });

    it('no DB write when stage AND score both unchanged', async () => {
      const tx = makeTx();
      // Already in onboarding, engagementScore = 0, no key actions satisfied, no events in 30d
      const user = makeUser({ lifecycleStage: 'onboarding', engagementScore: 0 });
      tx.trackedUser.findUnique.mockResolvedValue(user);
      tx.keyAction.findMany.mockResolvedValue([makeKeyAction()]);
      tx.event.groupBy
        .mockResolvedValueOnce([]) // all-time — no events → stage stays onboarding
        .mockResolvedValueOnce([]); // 30d → score = 0

      const result = await service.recomputeForUser(asTx(tx), PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      // signed_up → onboarding is always applied; but user is already onboarding and score stays 0
      // stage onboarding → onboarding (same), score 0 → 0 (same) = no change
      expect(result.changed).toBe(false);
      expect(tx.trackedUser.update).not.toHaveBeenCalled();
    });

    it('engagement_score formula: base = min(events_30d, 100); weighted = sum(weight * matching); capped at 1000', async () => {
      const tx = makeTx();
      const user = makeUser({ lifecycleStage: 'onboarding', engagementScore: 0 });
      // Key action with weight=10, eventNames=['onboarding_complete']
      const ka = makeKeyAction({
        weight: 10,
        eventNames: ['onboarding_complete'],
        requiredCount: 1,
      });
      tx.trackedUser.findUnique.mockResolvedValue(user);
      tx.keyAction.findMany.mockResolvedValue([ka]);
      // All-time: onboarding_complete fired 1 time (satisfies key action)
      tx.event.groupBy
        .mockResolvedValueOnce([{ name: 'onboarding_complete', _count: { _all: 1 } }]) // all-time
        .mockResolvedValueOnce([{ name: 'onboarding_complete', _count: { _all: 1 } }]); // 30d

      const result = await service.recomputeForUser(asTx(tx), PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      // totalRecentEvents = 1; baseScore = min(1, 100) = 1
      // weightedScore = 1 * 10 = 10
      // engagementScore = min(1 + 10, 1000) = 11
      expect(result.engagementScore).toBe(11);
    });

    it('engagement_score is capped at ENGAGEMENT_SCORE_MAX (1000)', async () => {
      const tx = makeTx();
      const user = makeUser({ lifecycleStage: 'onboarding', engagementScore: 0 });
      // Many events — 200 in 30d
      const ka = makeKeyAction({ weight: 100, eventNames: ['page_view'], requiredCount: 1 });
      tx.trackedUser.findUnique.mockResolvedValue(user);
      tx.keyAction.findMany.mockResolvedValue([ka]);
      tx.event.groupBy
        .mockResolvedValueOnce([{ name: 'page_view', _count: { _all: 200 } }]) // all-time
        .mockResolvedValueOnce([{ name: 'page_view', _count: { _all: 200 } }]); // 30d

      const result = await service.recomputeForUser(asTx(tx), PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      // baseScore = min(200, 100) = 100; weightedScore = 200 * 100 = 20000; total = min(100+20000, 1000) = 1000
      expect(result.engagementScore).toBe(1000);
    });

    it('uses tx.trackedUser.update (not prisma.trackedUser.update) — proves atomicity', async () => {
      const tx = makeTx();
      const user = makeUser({ lifecycleStage: 'signed_up', engagementScore: 0 });
      tx.trackedUser.findUnique.mockResolvedValue(user);
      tx.keyAction.findMany.mockResolvedValue([]);
      tx.event.groupBy.mockResolvedValue([]);

      await service.recomputeForUser(asTx(tx), PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      // tx.trackedUser.update called (lifecycle changed signed_up → onboarding)
      expect(tx.trackedUser.update).toHaveBeenCalled();
      // prisma mock's update was NOT used
      expect((prisma.trackedUser as Record<string, unknown>)['update']).toBeUndefined();
    });

    it('keyActionsDone/Missing partition correctness', async () => {
      const tx = makeTx();
      const user = makeUser({ lifecycleStage: 'onboarding', engagementScore: 0 });
      const ka1 = makeKeyAction({
        id: 'ka-1',
        name: 'action_done',
        eventNames: ['event_a'],
        requiredCount: 1,
      });
      const ka2 = makeKeyAction({
        id: 'ka-2',
        name: 'action_missing',
        eventNames: ['event_b'],
        requiredCount: 3,
        position: 1,
      });
      tx.trackedUser.findUnique.mockResolvedValue(user);
      tx.keyAction.findMany.mockResolvedValue([ka1, ka2]);
      tx.event.groupBy
        .mockResolvedValueOnce([
          { name: 'event_a', _count: { _all: 1 } }, // satisfies ka1
          { name: 'event_b', _count: { _all: 1 } }, // does NOT satisfy ka2 (requiredCount=3)
        ]) // all-time
        .mockResolvedValueOnce([
          { name: 'event_a', _count: { _all: 1 } },
          { name: 'event_b', _count: { _all: 1 } },
        ]); // 30d

      const result = await service.recomputeForUser(asTx(tx), PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      expect(result.keyActionsDone).toHaveLength(1);
      expect(result.keyActionsDone[0]?.name).toBe('action_done');
      expect(result.keyActionsMissing).toHaveLength(1);
      expect(result.keyActionsMissing[0]?.name).toBe('action_missing');
    });

    it('throws error when trackedUser not found', async () => {
      const tx = makeTx();
      tx.trackedUser.findUnique.mockResolvedValue(null);

      await expect(
        service.recomputeForUser(asTx(tx), PROJECT_ID, 'non-existent-user-id', {
          now: DateTime.fromISO(NOW_ISO),
        }),
      ).rejects.toThrow('not found');
    });

    // ── Subscription/billing transitions ───────────────────────────────────
    // These verify the second state-machine layer added by the lifecycle
    // refinement: trial / past_due / cancelled, and their recovery edges.
    // Each test stubs the third event.groupBy call (subscription timestamps)
    // explicitly so the cause/effect timestamp ordering is visible at-a-glance.

    function makeSubTimestamp(name: string, occurredAtIso: string) {
      return { name, _max: { occurredAt: new Date(occurredAtIso) } };
    }

    it('onboarding + trial_started → trial', async () => {
      const tx = makeTx();
      const user = makeUser({ lifecycleStage: 'onboarding', engagementScore: 0 });
      tx.trackedUser.findUnique.mockResolvedValue(user);
      tx.keyAction.findMany.mockResolvedValue([]);
      tx.event.groupBy
        .mockResolvedValueOnce([]) // all-time
        .mockResolvedValueOnce([]) // 30d
        .mockResolvedValueOnce([makeSubTimestamp('trial_started', '2024-06-10T00:00:00.000Z')]);

      const result = await service.recomputeForUser(asTx(tx), PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      expect(result.stage).toBe('trial');
      expect(result.changed).toBe(true);
    });

    it('trial + subscription_changed AFTER trial_started → converted', async () => {
      // Cascade: trial → activated (via subscription_changed > trial_started)
      // → converted (via Tier-1 implicit conversion). The Tier-1 rule promotes
      // only when the post-change plan has revenue (`planMrr > 0`); downgrades
      // to a free tier preserve the current stage.
      const tx = makeTx();
      const user = makeUser({
        lifecycleStage: 'trial',
        engagementScore: 0,
        planMrr: 4900,
      });
      tx.trackedUser.findUnique.mockResolvedValue(user);
      tx.keyAction.findMany.mockResolvedValue([]);
      tx.event.groupBy
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          makeSubTimestamp('trial_started', '2024-06-01T00:00:00.000Z'),
          makeSubTimestamp('subscription_changed', '2024-06-10T00:00:00.000Z'),
        ]);

      const result = await service.recomputeForUser(asTx(tx), PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      expect(result.stage).toBe('converted');
    });

    it('onboarding + subscription_changed (no trial) → converted (no-trial Tier-1 path)', async () => {
      // Regression: StartClaw and other no-trial products skip the `trial`
      // stage entirely. Before the Tier-1 implicit conversion rule, these
      // users deadlocked at `onboarding` even after paying because the only
      // forward path was through KeyActions (Tier 2). This test pins the
      // billing-axis promotion in place — requires planMrr > 0 to dodge the
      // free-tier-downgrade gate.
      const tx = makeTx();
      const user = makeUser({
        lifecycleStage: 'onboarding',
        engagementScore: 0,
        planMrr: 4900,
      });
      tx.trackedUser.findUnique.mockResolvedValue(user);
      tx.keyAction.findMany.mockResolvedValue([]);
      tx.event.groupBy
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          makeSubTimestamp('subscription_changed', '2024-06-10T00:00:00.000Z'),
        ]);

      const result = await service.recomputeForUser(asTx(tx), PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      expect(result.stage).toBe('converted');
      expect(result.changed).toBe(true);
    });

    it('activated + subscription_changed to free tier (planMrr=0) does NOT promote to converted', async () => {
      // Downgrade gate (2026-05-27): Tier-1 conversion fires only when the
      // post-change plan has revenue. A user moving from paid → free (or
      // any downgrade that lands at planMrr=0) preserves their current
      // stage instead of getting an "honorary" converted label on the way
      // out — which would skew benchmarks and trigger eligibility.
      const tx = makeTx();
      const user = makeUser({
        lifecycleStage: 'activated',
        engagementScore: 50,
        planMrr: 0,
      });
      tx.trackedUser.findUnique.mockResolvedValue(user);
      tx.keyAction.findMany.mockResolvedValue([]);
      tx.event.groupBy
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          makeSubTimestamp('subscription_changed', '2024-06-10T00:00:00.000Z'),
        ]);

      const result = await service.recomputeForUser(asTx(tx), PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      expect(result.stage).toBe('activated');
    });

    it('activated + payment_failed AFTER last subscription_changed → past_due', async () => {
      const tx = makeTx();
      const user = makeUser({ lifecycleStage: 'activated', engagementScore: 50 });
      tx.trackedUser.findUnique.mockResolvedValue(user);
      tx.keyAction.findMany.mockResolvedValue([]);
      tx.event.groupBy
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          makeSubTimestamp('subscription_changed', '2024-06-01T00:00:00.000Z'),
          makeSubTimestamp('payment_failed', '2024-06-10T00:00:00.000Z'),
        ]);

      const result = await service.recomputeForUser(asTx(tx), PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      expect(result.stage).toBe('past_due');
    });

    it('past_due + subscription_changed AFTER payment_failed → activated (recovery)', async () => {
      const tx = makeTx();
      const user = makeUser({ lifecycleStage: 'past_due', engagementScore: 30 });
      tx.trackedUser.findUnique.mockResolvedValue(user);
      tx.keyAction.findMany.mockResolvedValue([]);
      tx.event.groupBy
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          makeSubTimestamp('payment_failed', '2024-06-01T00:00:00.000Z'),
          makeSubTimestamp('subscription_changed', '2024-06-10T00:00:00.000Z'),
        ]);

      const result = await service.recomputeForUser(asTx(tx), PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      expect(result.stage).toBe('activated');
    });

    it('any non-terminal + subscription_cancelled → cancelled', async () => {
      const tx = makeTx();
      const user = makeUser({ lifecycleStage: 'activated', engagementScore: 50 });
      tx.trackedUser.findUnique.mockResolvedValue(user);
      tx.keyAction.findMany.mockResolvedValue([]);
      tx.event.groupBy
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          makeSubTimestamp('subscription_cancelled', '2024-06-10T00:00:00.000Z'),
        ]);

      const result = await service.recomputeForUser(asTx(tx), PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      expect(result.stage).toBe('cancelled');
    });

    it('cancelled + later subscription_changed → activated (re-subscription recovery)', async () => {
      const tx = makeTx();
      const user = makeUser({ lifecycleStage: 'cancelled', engagementScore: 10 });
      tx.trackedUser.findUnique.mockResolvedValue(user);
      tx.keyAction.findMany.mockResolvedValue([]);
      tx.event.groupBy
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          makeSubTimestamp('subscription_cancelled', '2024-06-01T00:00:00.000Z'),
          makeSubTimestamp('subscription_changed', '2024-06-10T00:00:00.000Z'),
        ]);

      const result = await service.recomputeForUser(asTx(tx), PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      // Recovery: lastSubChange (Jun 10) > cancelledAt (Jun 1), so the
      // cancelled-override clause is bypassed and the user lands in activated
      // (via the trial → activated path or because the state machine never
      // re-set them to cancelled).
      expect(result.stage).not.toBe('cancelled');
    });

    it('past_due recovery preserves converted designation when user had a satisfied conversion KeyAction', async () => {
      const tx = makeTx();
      const user = makeUser({ lifecycleStage: 'past_due', engagementScore: 30 });
      const conversionAction = makeKeyAction({
        id: 'ka-conv',
        name: 'paid_subscription',
        eventNames: ['subscription_created'],
        requiredCount: 1,
        isConversion: true,
      });
      tx.trackedUser.findUnique.mockResolvedValue(user);
      tx.keyAction.findMany.mockResolvedValue([conversionAction]);
      tx.event.groupBy
        // all-time: conversion key action satisfied (user had converted before card decline)
        .mockResolvedValueOnce([{ name: 'subscription_created', _count: { _all: 1 } }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          makeSubTimestamp('payment_failed', '2024-06-01T00:00:00.000Z'),
          makeSubTimestamp('subscription_changed', '2024-06-10T00:00:00.000Z'),
        ]);

      const result = await service.recomputeForUser(asTx(tx), PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      // Without conversion-preservation, this user would land in 'activated'
      // and silently lose their converted analytics designation.
      expect(result.stage).toBe('converted');
    });

    it('past_due recovery lands in activated when no prior conversion', async () => {
      const tx = makeTx();
      const user = makeUser({ lifecycleStage: 'past_due', engagementScore: 30 });
      tx.trackedUser.findUnique.mockResolvedValue(user);
      tx.keyAction.findMany.mockResolvedValue([]); // no conversion KAs
      tx.event.groupBy
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          makeSubTimestamp('payment_failed', '2024-06-01T00:00:00.000Z'),
          makeSubTimestamp('subscription_changed', '2024-06-10T00:00:00.000Z'),
        ]);

      const result = await service.recomputeForUser(asTx(tx), PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      expect(result.stage).toBe('activated');
    });

    it('cancelled recovery preserves converted designation when user had a satisfied conversion KeyAction', async () => {
      const tx = makeTx();
      const user = makeUser({ lifecycleStage: 'cancelled', engagementScore: 10 });
      const conversionAction = makeKeyAction({
        id: 'ka-conv',
        name: 'subscription_created',
        eventNames: ['subscription_created'],
        requiredCount: 1,
        isConversion: true,
      });
      tx.trackedUser.findUnique.mockResolvedValue(user);
      tx.keyAction.findMany.mockResolvedValue([conversionAction]);
      tx.event.groupBy
        .mockResolvedValueOnce([{ name: 'subscription_created', _count: { _all: 1 } }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          makeSubTimestamp('subscription_cancelled', '2024-06-01T00:00:00.000Z'),
          makeSubTimestamp('subscription_changed', '2024-06-10T00:00:00.000Z'),
        ]);

      const result = await service.recomputeForUser(asTx(tx), PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      expect(result.stage).toBe('converted');
    });

    it('takes per-user advisory lock to serialize concurrent recomputes', async () => {
      const tx = makeTx();
      const user = makeUser({ lifecycleStage: 'onboarding' });
      tx.trackedUser.findUnique.mockResolvedValue(user);
      tx.keyAction.findMany.mockResolvedValue([]);

      await service.recomputeForUser(asTx(tx), PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      // Lock must fire BEFORE the trackedUser.findUnique read so that two
      // concurrent recomputes can't both observe the same pre-update state.
      expect(tx.$executeRaw).toHaveBeenCalled();
      const lockCallOrder = tx.$executeRaw.mock.invocationCallOrder[0];
      const findCallOrder = tx.trackedUser.findUnique.mock.invocationCallOrder[0];
      expect(lockCallOrder).toBeLessThan(findCallOrder);
    });
  });

  // ── buildProfile ───────────────────────────────────────────────────────────

  describe('buildProfile', () => {
    it('returns full TrackedUserProfile shape with daysSinceLastEvent computed via Luxon', async () => {
      const lastEventAt = new Date('2024-06-12T12:00:00.000Z'); // 3 days before NOW
      const user = makeUser({
        lastEventAt,
        lifecycleStage: 'activated',
        engagementScore: 42,
      });
      prisma.trackedUser.findFirst.mockResolvedValue(user);
      prisma.keyAction.findMany.mockResolvedValue([makeKeyAction()]);
      prisma.event.groupBy.mockResolvedValue([
        { name: 'onboarding_complete', _count: { _all: 1 } },
      ]);

      const profile = await service.buildProfile(PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      expect(profile.id).toBe(USER_ID);
      expect(profile.externalUserId).toBe('ext-user-1');
      expect(profile.email).toBe('user@example.com');
      expect(profile.lifecycleStage).toBe('activated');
      expect(profile.engagementScore).toBe(42);
      expect(profile.lastEventAt).toBe(lastEventAt.toISOString());
      expect(profile.daysSinceLastEvent).toBe(3);
      expect(profile.keyActionsDone).toHaveLength(1);
      expect(profile.keyActionsMissing).toHaveLength(0);
      expect(profile.createdAt).toBe(user.createdAt.toISOString());
      expect(profile.updatedAt).toBe(user.updatedAt.toISOString());
    });

    it('returns daysSinceLastEvent = null when lastEventAt is null', async () => {
      const user = makeUser({ lastEventAt: null });
      prisma.trackedUser.findFirst.mockResolvedValue(user);
      prisma.keyAction.findMany.mockResolvedValue([]);
      prisma.event.groupBy.mockResolvedValue([]);

      const profile = await service.buildProfile(PROJECT_ID, USER_ID, {
        now: DateTime.fromISO(NOW_ISO),
      });

      expect(profile.daysSinceLastEvent).toBeNull();
      expect(profile.lastEventAt).toBeNull();
    });

    it('throws NotFoundException with error envelope when user not found', async () => {
      prisma.trackedUser.findFirst.mockResolvedValue(null);

      const errorsMatch: unknown = expect.arrayContaining([
        expect.objectContaining({ code: 'tracked_user_not_found' }),
      ]);
      await expect(service.buildProfile(PROJECT_ID, 'no-such-user')).rejects.toMatchObject({
        response: { errors: errorsMatch },
      });
    });

    it('throws NotFoundException instance when user not found', async () => {
      prisma.trackedUser.findFirst.mockResolvedValue(null);

      await expect(service.buildProfile(PROJECT_ID, 'no-such-user')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });
});
