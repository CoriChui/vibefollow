/**
 * IngestProcessor unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { IngestProcessor } from './ingest.processor.js';
import { IngestService } from './ingest.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { GeoIpService } from '../../common/geoip/geoip.service.js';
import { LifecycleService } from '../lifecycle/lifecycle.service.js';
import { IdempotencyService } from '../../common/idempotency/idempotency.service.js';
import { QueueName } from '../../queues/queue-names.js';
import type { TrackedUserUpsertDto, EventCreateDto } from '@ai-revenue-manager/shared';

// ── Fake data helpers ──────────────────────────────────────────────────────────

const NOW = new Date('2024-06-01T10:00:00.000Z');
const EARLIER = new Date('2024-06-01T09:00:00.000Z');

function makeTrackedUser(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'user-uuid-1',
    projectId: 'proj-uuid-1',
    externalUserId: 'ext-user-1',
    email: null,
    timezone: null,
    traits: {},
    lifecycleStage: 'signed_up',
    engagementScore: 0,
    createdAt: NOW,
    updatedAt: NOW,
    lastEventAt: null,
    ...overrides,
  };
}

function makeJob(name: string, data: Record<string, unknown>) {
  return { name, data } as import('bullmq').Job;
}

// ── Mocks ─────────────────────────────────────────────────────────────────────

function makePrismaMock() {
  const trackedUser = {
    findUnique: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  };
  const event = {
    create: jest.fn(),
  };
  // M2 of chat-first onboarding — the processor flips
  // Project.firstEventReceivedAt on first ever event ingestion. The
  // mock returns `count: 0` by default so the call is observable but
  // doesn't influence the surrounding flow.
  const project = {
    updateMany: jest.fn().mockResolvedValue({ count: 0 }),
  };

  // $transaction calls the callback with the same mock object as `tx`
  const prisma = {
    trackedUser,
    event,
    project,
    $transaction: jest
      .fn()
      .mockImplementation((cb: (tx: typeof prisma) => Promise<unknown>) => cb(prisma)),
  };
  return prisma;
}

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('IngestProcessor', () => {
  let processor: IngestProcessor;
  let prisma: ReturnType<typeof makePrismaMock>;
  let geo: { resolveTimezone: jest.Mock };
  let lifecycleService: { recomputeForUser: jest.Mock };

  beforeEach(async () => {
    jest.clearAllMocks();

    prisma = makePrismaMock();
    geo = { resolveTimezone: jest.fn().mockResolvedValue(null) };
    lifecycleService = { recomputeForUser: jest.fn().mockResolvedValue({ changed: false }) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        IngestProcessor,
        IngestService,
        { provide: PrismaService, useValue: prisma },
        { provide: GeoIpService, useValue: geo },
        { provide: LifecycleService, useValue: lifecycleService },
        { provide: IdempotencyService, useValue: { tryClaim: jest.fn().mockResolvedValue(true) } },
        { provide: getQueueToken(QueueName.Ingest), useValue: { add: jest.fn() } },
      ],
    }).compile();

    processor = module.get<IngestProcessor>(IngestProcessor);
  });

  // ── user.upsert ────────────────────────────────────────────────────────────

  describe('user.upsert', () => {
    it('creates a new TrackedUser when none exists', async () => {
      prisma.trackedUser.findUnique.mockResolvedValue(null);
      prisma.trackedUser.create.mockResolvedValue(makeTrackedUser());

      const dto: TrackedUserUpsertDto = {
        external_user_id: 'ext-user-1',
        email: 'test@example.com',
        timezone: 'America/New_York',
        traits: { plan: 'pro' },
      };

      await processor.process(makeJob('user.upsert', { projectId: 'proj-uuid-1', dto }));

      expect(prisma.trackedUser.create).toHaveBeenCalledTimes(1);
      const createArg = (
        prisma.trackedUser.create.mock.calls[0] as [{ data: Record<string, unknown> }]
      )[0];
      expect(createArg.data.externalUserId).toBe('ext-user-1');
      expect(createArg.data.email).toBe('test@example.com');
      expect(createArg.data.timezone).toBe('America/New_York');
      expect(createArg.data.traits).toEqual({ plan: 'pro' });
      expect(prisma.trackedUser.update).not.toHaveBeenCalled();
    });

    it('updates existing TrackedUser and shallow-merges traits, preserving email/timezone if dto omits them', async () => {
      const existing = makeTrackedUser({
        email: 'existing@example.com',
        timezone: 'Europe/London',
        traits: { plan: 'free', company: 'Acme' },
      });
      prisma.trackedUser.findUnique.mockResolvedValue(existing);
      prisma.trackedUser.update.mockResolvedValue(existing);

      const dto: TrackedUserUpsertDto = {
        external_user_id: 'ext-user-1',
        traits: { plan: 'pro' }, // overrides plan, keeps company
        // email and timezone intentionally omitted
      };

      await processor.process(makeJob('user.upsert', { projectId: 'proj-uuid-1', dto }));

      expect(prisma.trackedUser.create).not.toHaveBeenCalled();
      expect(prisma.trackedUser.update).toHaveBeenCalledTimes(1);
      const updateArg = (
        prisma.trackedUser.update.mock.calls[0] as [
          { where: Record<string, unknown>; data: Record<string, unknown> },
        ]
      )[0];
      // email and timezone preserved from existing
      expect(updateArg.data.email).toBe('existing@example.com');
      expect(updateArg.data.timezone).toBe('Europe/London');
      // traits shallow-merged: plan overridden, company kept
      expect(updateArg.data.traits).toEqual({ plan: 'pro', company: 'Acme' });
    });

    it('uses composite projectId + externalUserId key for findUnique', async () => {
      const projectIdA = 'proj-A';
      const projectIdB = 'proj-B';
      const externalUserId = 'shared-user';

      prisma.trackedUser.findUnique.mockResolvedValue(null);
      prisma.trackedUser.create.mockResolvedValue(makeTrackedUser());

      const dto: TrackedUserUpsertDto = { external_user_id: externalUserId };

      await processor.process(makeJob('user.upsert', { projectId: projectIdA, dto }));
      await processor.process(makeJob('user.upsert', { projectId: projectIdB, dto }));

      expect(prisma.trackedUser.findUnique).toHaveBeenCalledTimes(2);
      const call1 = (
        prisma.trackedUser.findUnique.mock.calls[0] as [{ where: Record<string, unknown> }]
      )[0];
      const call2 = (
        prisma.trackedUser.findUnique.mock.calls[1] as [{ where: Record<string, unknown> }]
      )[0];
      expect(call1.where).toEqual({
        projectId_externalUserId: { projectId: projectIdA, externalUserId },
      });
      expect(call2.where).toEqual({
        projectId_externalUserId: { projectId: projectIdB, externalUserId },
      });
    });
  });

  // ── event.create ──────────────────────────────────────────────────────────

  describe('event.create', () => {
    it('does NOT update lastEventAt when occurredAt < user.lastEventAt', async () => {
      const user = makeTrackedUser({ lastEventAt: NOW, timezone: 'UTC' });
      prisma.trackedUser.findUnique.mockResolvedValue(user);
      prisma.event.create.mockResolvedValue({});

      const dto: EventCreateDto = {
        external_user_id: 'ext-user-1',
        name: 'page_viewed',
      };

      // occurredAt = EARLIER, user.lastEventAt = NOW → no bump
      await processor.process(
        makeJob('event.create', {
          projectId: 'proj-uuid-1',
          ip: null,
          dto,
          occurredAtIso: EARLIER.toISOString(),
        }),
      );

      expect(prisma.event.create).toHaveBeenCalledTimes(1);
      // lastEventAt update should NOT be called (occurredAt < lastEventAt)
      expect(prisma.trackedUser.update).not.toHaveBeenCalled();
    });

    it('creates TrackedUser inside transaction when user does not exist', async () => {
      const newUser = makeTrackedUser();
      prisma.trackedUser.findUnique.mockResolvedValue(null);
      prisma.trackedUser.create.mockResolvedValue(newUser);
      prisma.event.create.mockResolvedValue({});
      prisma.trackedUser.update.mockResolvedValue(newUser);

      const dto: EventCreateDto = {
        external_user_id: 'ext-user-1',
        name: 'signed_up',
      };

      await processor.process(
        makeJob('event.create', {
          projectId: 'proj-uuid-1',
          ip: null,
          dto,
          occurredAtIso: NOW.toISOString(),
        }),
      );

      expect(prisma.trackedUser.create).toHaveBeenCalledTimes(1);
      expect(prisma.event.create).toHaveBeenCalledTimes(1);
    });

    it('calls GeoIP for a new user with a public IP and updates timezone', async () => {
      const newUser = makeTrackedUser({ timezone: null });
      prisma.trackedUser.findUnique.mockResolvedValue(null);
      prisma.trackedUser.create.mockResolvedValue(newUser);
      prisma.event.create.mockResolvedValue({});
      prisma.trackedUser.update.mockResolvedValue(newUser);
      geo.resolveTimezone.mockResolvedValue('America/Chicago');

      const dto: EventCreateDto = {
        external_user_id: 'ext-user-1',
        name: 'page_viewed',
      };

      await processor.process(
        makeJob('event.create', {
          projectId: 'proj-uuid-1',
          ip: '8.8.8.8',
          dto,
          occurredAtIso: NOW.toISOString(),
        }),
      );

      expect(geo.resolveTimezone).toHaveBeenCalledWith('8.8.8.8');
      // First update call should set timezone
      const updateCalls = prisma.trackedUser.update.mock.calls as Array<
        [{ where: Record<string, unknown>; data: Record<string, unknown> }]
      >;
      const timezoneUpdate = updateCalls.find((c) => c[0].data.timezone !== undefined);
      expect(timezoneUpdate).toBeDefined();
      expect(timezoneUpdate![0].data.timezone).toBe('America/Chicago');
    });

    it('skips GeoIP for existing user that already has a timezone', async () => {
      const user = makeTrackedUser({ timezone: 'Europe/Paris', lastEventAt: EARLIER });
      prisma.trackedUser.findUnique.mockResolvedValue(user);
      prisma.event.create.mockResolvedValue({});
      prisma.trackedUser.update.mockResolvedValue(user);

      const dto: EventCreateDto = {
        external_user_id: 'ext-user-1',
        name: 'page_viewed',
      };

      await processor.process(
        makeJob('event.create', {
          projectId: 'proj-uuid-1',
          ip: '8.8.8.8',
          dto,
          occurredAtIso: NOW.toISOString(),
        }),
      );

      expect(geo.resolveTimezone).not.toHaveBeenCalled();
    });

    it('does not call GeoIP when ip is null', async () => {
      const user = makeTrackedUser({ timezone: null });
      prisma.trackedUser.findUnique.mockResolvedValue(user);
      prisma.event.create.mockResolvedValue({});
      prisma.trackedUser.update.mockResolvedValue(user);

      const dto: EventCreateDto = {
        external_user_id: 'ext-user-1',
        name: 'page_viewed',
      };

      await processor.process(
        makeJob('event.create', {
          projectId: 'proj-uuid-1',
          ip: null,
          dto,
          occurredAtIso: NOW.toISOString(),
        }),
      );

      expect(geo.resolveTimezone).not.toHaveBeenCalled();
    });

    it('calls lifecycleService.recomputeForUser with the same tx and correct (projectId, user.id)', async () => {
      const existingUser = makeTrackedUser({ lastEventAt: null });
      prisma.trackedUser.findUnique.mockResolvedValue(existingUser);
      prisma.event.create.mockResolvedValue({});
      prisma.trackedUser.update.mockResolvedValue(existingUser);

      const dto: EventCreateDto = {
        external_user_id: 'ext-user-1',
        name: 'page_viewed',
      };

      await processor.process(
        makeJob('event.create', {
          projectId: 'proj-uuid-1',
          ip: null,
          dto,
          occurredAtIso: NOW.toISOString(),
        }),
      );

      expect(lifecycleService.recomputeForUser).toHaveBeenCalledTimes(1);
      // The tx passed to recomputeForUser must be the same object as the one used for event.create.
      // Since $transaction passes `prisma` as tx, we verify it was called with the prisma mock.
      const [txArg, projectIdArg, userIdArg] = lifecycleService.recomputeForUser.mock.calls[0] as [
        unknown,
        string,
        string,
      ];
      expect(txArg).toBe(prisma); // same tx reference
      expect(projectIdArg).toBe('proj-uuid-1');
      expect(userIdArg).toBe(existingUser.id);
    });

    it('still creates event even when GeoIP throws (defense-in-depth)', async () => {
      const newUser = makeTrackedUser({ timezone: null });
      prisma.trackedUser.findUnique.mockResolvedValue(null);
      prisma.trackedUser.create.mockResolvedValue(newUser);
      prisma.event.create.mockResolvedValue({});
      prisma.trackedUser.update.mockResolvedValue(newUser);
      geo.resolveTimezone.mockRejectedValue(new Error('GeoIP service exploded'));

      const dto: EventCreateDto = {
        external_user_id: 'ext-user-1',
        name: 'page_viewed',
      };

      // Must NOT throw
      await expect(
        processor.process(
          makeJob('event.create', {
            projectId: 'proj-uuid-1',
            ip: '8.8.8.8',
            dto,
            occurredAtIso: NOW.toISOString(),
          }),
        ),
      ).resolves.toBeUndefined();

      expect(prisma.event.create).toHaveBeenCalledTimes(1);
    });

    it('flips Project.firstEventReceivedAt on first-ever event (M2 concierge hook)', async () => {
      prisma.trackedUser.findUnique.mockResolvedValue(makeTrackedUser());
      prisma.event.create.mockResolvedValue({});
      const dto: EventCreateDto = {
        external_user_id: 'ext-user-1',
        name: 'page_viewed',
      };

      await processor.process(
        makeJob('event.create', {
          projectId: 'proj-uuid-1',
          ip: null,
          dto,
          occurredAtIso: NOW.toISOString(),
        }),
      );

      expect(prisma.project.updateMany).toHaveBeenCalledTimes(1);
      const callArg = (
        prisma.project.updateMany.mock.calls[0] as [
          {
            where: { id: string; firstEventReceivedAt: null };
            data: { firstEventReceivedAt: Date };
          },
        ]
      )[0];
      // The idempotent WHERE clause means this is a no-op for projects
      // already past their first event — that's the invariant we want.
      expect(callArg.where).toEqual({
        id: 'proj-uuid-1',
        firstEventReceivedAt: null,
      });
      expect(callArg.data.firstEventReceivedAt).toBeInstanceOf(Date);
    });

    // ─── suppressTriggersUntil watermark dissolution ──────────────────────
    //
    // Imported users carry a watermark that excludes them from trigger rules.
    // The moment a real (non-import) event arrives, the watermark is cleared
    // so they become first-class citizens. CSV-emitted synthetic events
    // (fromImport=true) must NOT trigger this dissolution.

    it('clears suppress_triggers_until when a real event lands on a suppressed user', async () => {
      prisma.trackedUser.findUnique.mockResolvedValue(
        makeTrackedUser({ suppressTriggersUntil: EARLIER }),
      );

      const dto: EventCreateDto = {
        external_user_id: 'ext-user-1',
        name: 'app_opened',
        timestamp: NOW.toISOString(),
      };

      await processor.process(
        makeJob('event.create', {
          projectId: 'proj-uuid-1',
          ip: null,
          dto,
          occurredAtIso: NOW.toISOString(),
        }),
      );

      const calls = prisma.trackedUser.update.mock.calls as Array<
        [{ data: Record<string, unknown> }]
      >;
      const watermarkUpdate = calls.find((call) => call[0].data.suppressTriggersUntil === null);
      expect(watermarkUpdate).toBeDefined();
    });

    it('does NOT clear suppress_triggers_until on a user without a watermark', async () => {
      prisma.trackedUser.findUnique.mockResolvedValue(
        makeTrackedUser({ suppressTriggersUntil: null }),
      );

      const dto: EventCreateDto = {
        external_user_id: 'ext-user-1',
        name: 'app_opened',
        timestamp: NOW.toISOString(),
      };

      await processor.process(
        makeJob('event.create', {
          projectId: 'proj-uuid-1',
          ip: null,
          dto,
          occurredAtIso: NOW.toISOString(),
        }),
      );

      const calls = prisma.trackedUser.update.mock.calls as Array<
        [{ data: Record<string, unknown> }]
      >;
      const watermarkUpdate = calls.find((call) => 'suppressTriggersUntil' in call[0].data);
      expect(watermarkUpdate).toBeUndefined();
    });
  });
});
