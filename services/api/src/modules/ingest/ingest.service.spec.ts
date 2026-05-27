/**
 * IngestService unit tests.
 * TZ=UTC is enforced in jest.setup.cjs.
 */

import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { QueueName } from '../../queues/queue-names.js';
import { IdempotencyService } from '../../common/idempotency/idempotency.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { GeoIpService } from '../../common/geoip/geoip.service.js';
import { LifecycleService } from '../lifecycle/lifecycle.service.js';
import { IngestService } from './ingest.service.js';
import type {
  TrackedUserUpsertDto,
  EventCreateDto,
  BatchEventCreateDto,
} from '@ai-revenue-manager/shared';

// ── Mocks ─────────────────────────────────────────────────────────────────────

const mockQueueAdd = jest.fn().mockResolvedValue(undefined);

const mockQueue = {
  add: mockQueueAdd,
};

const mockIdempotencyTryClaim = jest.fn().mockResolvedValue(true);

const mockIdempotencyService = {
  tryClaim: mockIdempotencyTryClaim,
};

const mockPrismaEventFindMany = jest.fn().mockResolvedValue([]);
const mockPrismaEventGroupBy = jest.fn().mockResolvedValue([]);
const mockPrismaService = {
  event: {
    findMany: mockPrismaEventFindMany,
    groupBy: mockPrismaEventGroupBy,
  },
};

const mockGeoIpService = {
  resolveTimezone: jest.fn().mockResolvedValue(null),
};

const mockLifecycleService = {
  recomputeForUser: jest.fn().mockResolvedValue(undefined),
};

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('IngestService', () => {
  let service: IngestService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockIdempotencyTryClaim.mockResolvedValue(true);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        IngestService,
        {
          provide: getQueueToken(QueueName.Ingest),
          useValue: mockQueue,
        },
        {
          provide: IdempotencyService,
          useValue: mockIdempotencyService,
        },
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
        {
          provide: GeoIpService,
          useValue: mockGeoIpService,
        },
        {
          provide: LifecycleService,
          useValue: mockLifecycleService,
        },
      ],
    }).compile();

    service = module.get<IngestService>(IngestService);
  });

  // ── normalizeOccurredAt ───────────────────────────────────────────────────

  describe('normalizeOccurredAt', () => {
    it('normalizes ISO with offset to UTC ISO', () => {
      // 2024-01-15T12:00:00+05:00 => 2024-01-15T07:00:00.000Z
      const result = service.normalizeOccurredAt('2024-01-15T12:00:00+05:00');
      expect(result).toBe('2024-01-15T07:00:00.000Z');
    });

    it('returns current UTC ISO when no raw provided', () => {
      const before = Date.now();
      jest.useFakeTimers();
      const fakeNow = new Date('2024-06-01T10:00:00.000Z').getTime();
      jest.setSystemTime(fakeNow);

      const result = service.normalizeOccurredAt();
      expect(result).toBe('2024-06-01T10:00:00.000Z');

      jest.useRealTimers();
      void before;
    });

    it('throws BadRequestException with envelope error for invalid input', () => {
      expect(() => service.normalizeOccurredAt('not-a-date')).toThrow(BadRequestException);
      try {
        service.normalizeOccurredAt('not-a-date');
      } catch (err) {
        expect(err).toBeInstanceOf(BadRequestException);
        const response = (err as BadRequestException).getResponse() as {
          errors: Array<{ code: string; field: string }>;
        };
        expect(response.errors[0].code).toBe('validation');
        expect(response.errors[0].field).toBe('timestamp');
      }
    });
  });

  // ── enqueueUserUpsert ─────────────────────────────────────────────────────

  describe('enqueueUserUpsert', () => {
    it('calls queue.add with user.upsert and the expected payload', async () => {
      const projectId = 'proj-123';
      const dto: TrackedUserUpsertDto = {
        external_user_id: 'user-abc',
        email: 'test@example.com',
      };

      await service.enqueueUserUpsert(projectId, dto);

      expect(mockQueueAdd).toHaveBeenCalledTimes(1);
      expect(mockQueueAdd).toHaveBeenCalledWith('user.upsert', {
        projectId,
        dto,
        suppressTriggers: false,
      });
    });
  });

  // ── enqueueEvent ──────────────────────────────────────────────────────────

  describe('enqueueEvent', () => {
    it('calls queue.add with event.create when idempotency claim succeeds', async () => {
      mockIdempotencyTryClaim.mockResolvedValue(true);
      const projectId = 'proj-456';
      const ip = '1.2.3.4';
      const dto: EventCreateDto = {
        external_user_id: 'user-xyz',
        name: 'page_viewed',
        timestamp: '2024-03-01T00:00:00+00:00',
      };

      await service.enqueueEvent(projectId, ip, dto);

      expect(mockQueueAdd).toHaveBeenCalledTimes(1);
      const callArgs = mockQueueAdd.mock.calls[0] as [string, Record<string, unknown>];
      expect(callArgs[0]).toBe('event.create');
      expect(callArgs[1].projectId).toBe(projectId);
      expect(callArgs[1].ip).toBe(ip);
      expect(callArgs[1].dto).toEqual(dto);
      expect(typeof callArgs[1].occurredAtIso).toBe('string');
    });

    it('does NOT call queue.add when idempotency claim is rejected (duplicate)', async () => {
      mockIdempotencyTryClaim.mockResolvedValue(false);
      const dto: EventCreateDto = {
        external_user_id: 'user-xyz',
        name: 'page_viewed',
        timestamp: '2024-03-01T00:00:00+00:00',
      };

      await service.enqueueEvent('proj-456', '1.2.3.4', dto);

      expect(mockQueueAdd).not.toHaveBeenCalled();
    });
  });

  // ── enqueueBatch ──────────────────────────────────────────────────────────

  describe('enqueueBatch', () => {
    it('enqueues each unique event and drops duplicates', async () => {
      // First call succeeds (unique), second call for same event returns false (duplicate)
      mockIdempotencyTryClaim
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(true);

      const dto: BatchEventCreateDto = {
        events: [
          {
            external_user_id: 'user-1',
            name: 'signup',
            timestamp: '2024-01-01T00:00:00+00:00',
          },
          {
            external_user_id: 'user-1',
            name: 'signup',
            timestamp: '2024-01-01T00:00:00+00:00', // duplicate
          },
          {
            external_user_id: 'user-2',
            name: 'login',
            timestamp: '2024-01-01T01:00:00+00:00',
          },
        ],
        suppressTriggers: false,
      };

      await service.enqueueBatch('proj-789', '5.6.7.8', dto);

      // Only 2 unique events should be enqueued
      expect(mockQueueAdd).toHaveBeenCalledTimes(2);
      // Default path → suppressTriggers=false on every job payload.
      const firstCall = mockQueueAdd.mock.calls[0] as [string, { suppressTriggers: boolean }];
      expect(firstCall[1].suppressTriggers).toBe(false);
    });

    it('forwards suppressTriggers=true to every event job', async () => {
      mockIdempotencyTryClaim.mockResolvedValue(true);

      const dto: BatchEventCreateDto = {
        events: [
          {
            external_user_id: 'historical-user-1',
            name: 'user_signed_up',
            timestamp: '2023-06-01T00:00:00+00:00',
          },
          {
            external_user_id: 'historical-user-2',
            name: 'user_signed_up',
            timestamp: '2023-06-02T00:00:00+00:00',
          },
        ],
        suppressTriggers: true,
      };

      await service.enqueueBatch('proj-789', null, dto);

      expect(mockQueueAdd).toHaveBeenCalledTimes(2);
      const calls = mockQueueAdd.mock.calls as Array<[string, { suppressTriggers: boolean }]>;
      for (const call of calls) {
        expect(call[1].suppressTriggers).toBe(true);
      }
    });
  });

  // ── listRecentEvents ──────────────────────────────────────────────────────

  describe('listRecentEvents', () => {
    it('returns standard matchStatus for exact STANDARD_EVENT_NAMES', async () => {
      mockPrismaEventFindMany.mockResolvedValueOnce([
        {
          id: 'evt-1',
          name: 'user_signed_up',
          properties: { plan: 'trial' },
          receivedAt: new Date('2024-06-01T10:00:00.000Z'),
          trackedUser: { externalUserId: 'u_1' },
        },
      ]);
      const rows = await service.listRecentEvents('proj-1', 20);
      expect(rows).toHaveLength(1);
      expect(rows[0].matchStatus).toBe('standard');
      expect(rows[0].nearMissTo).toBeUndefined();
    });

    it('returns near-miss matchStatus for close-but-wrong event names', async () => {
      mockPrismaEventFindMany.mockResolvedValueOnce([
        {
          id: 'evt-2',
          name: 'user_signed_u', // 1 char off user_signed_up
          properties: {},
          receivedAt: new Date('2024-06-01T11:00:00.000Z'),
          trackedUser: { externalUserId: 'u_2' },
        },
      ]);
      const rows = await service.listRecentEvents('proj-1', 20);
      expect(rows[0].matchStatus).toBe('near-miss');
      expect(rows[0].nearMissTo).toBe('user_signed_up');
    });

    it('returns custom matchStatus for unrelated event names', async () => {
      mockPrismaEventFindMany.mockResolvedValueOnce([
        {
          id: 'evt-3',
          name: 'dashboard_created',
          properties: {},
          receivedAt: new Date('2024-06-01T12:00:00.000Z'),
          trackedUser: { externalUserId: 'u_3' },
        },
      ]);
      const rows = await service.listRecentEvents('proj-1', 20);
      expect(rows[0].matchStatus).toBe('custom');
      expect(rows[0].nearMissTo).toBeUndefined();
    });

    it('passes projectId and limit to prisma.event.findMany', async () => {
      mockPrismaEventFindMany.mockResolvedValueOnce([]);
      await service.listRecentEvents('proj-abc', 5);
      expect(mockPrismaEventFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { projectId: 'proj-abc' },
          take: 5,
        }),
      );
    });
  });

  // ── summarizeEvents ───────────────────────────────────────────────────────

  describe('summarizeEvents', () => {
    it('classifies each grouped row and folds it into the summary shape', async () => {
      const lastSeen1 = new Date('2024-06-01T10:00:00.000Z');
      const lastSeen2 = new Date('2024-06-01T11:00:00.000Z');
      const lastSeen3 = new Date('2024-06-01T12:00:00.000Z');
      mockPrismaEventGroupBy.mockResolvedValueOnce([
        { name: 'user_signed_up', _count: { _all: 43 }, _max: { receivedAt: lastSeen1 } },
        // Levenshtein ≤ 2 from user_signed_up → near-miss.
        { name: 'user_singed_up', _count: { _all: 3 }, _max: { receivedAt: lastSeen2 } },
        { name: 'feature_x_clicked', _count: { _all: 7 }, _max: { receivedAt: lastSeen3 } },
      ]);

      const rows = await service.summarizeEvents('proj-1');

      expect(rows).toHaveLength(3);
      expect(rows[0]).toMatchObject({
        name: 'user_signed_up',
        count: 43,
        matchStatus: 'standard',
      });
      expect(rows[0].nearMissTo).toBeUndefined();
      expect(rows[1]).toMatchObject({
        name: 'user_singed_up',
        count: 3,
        matchStatus: 'near-miss',
        nearMissTo: 'user_signed_up',
      });
      expect(rows[2]).toMatchObject({
        name: 'feature_x_clicked',
        count: 7,
        matchStatus: 'custom',
      });
    });

    it('orders the groupBy by count DESC then name ASC and scopes to projectId', async () => {
      mockPrismaEventGroupBy.mockResolvedValueOnce([]);
      await service.summarizeEvents('proj-abc');
      expect(mockPrismaEventGroupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { projectId: 'proj-abc' },
          by: ['name'],
        }),
      );
      const lastCall = mockPrismaEventGroupBy.mock.calls.at(-1) as unknown as
        | [{ orderBy: Array<Record<string, unknown>> }]
        | undefined;
      // Two-level orderBy: count desc, then name asc.
      expect(lastCall?.[0]?.orderBy).toEqual([{ _count: { name: 'desc' } }, { name: 'asc' }]);
    });

    it('returns an empty array when no events have been received', async () => {
      mockPrismaEventGroupBy.mockResolvedValueOnce([]);
      const rows = await service.summarizeEvents('proj-empty');
      expect(rows).toEqual([]);
    });
  });
});
