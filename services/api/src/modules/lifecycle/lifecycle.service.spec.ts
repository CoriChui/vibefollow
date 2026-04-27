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
};

function makeTx(): TxMock {
  return {
    trackedUser: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    keyAction: {
      findMany: jest.fn(),
    },
    event: {
      groupBy: jest.fn(),
    },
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
      const dataMatcher: unknown = expect.objectContaining({ lifecycleStage: 'onboarding' });
      const updateMatcher: unknown = expect.objectContaining({ data: dataMatcher });
      expect(tx.trackedUser.update).toHaveBeenCalledWith(updateMatcher);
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
