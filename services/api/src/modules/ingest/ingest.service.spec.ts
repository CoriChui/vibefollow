/**
 * IngestService unit tests.
 * TZ=UTC is enforced in jest.setup.cjs.
 */

import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { QueueName } from '../../queues/queue-names.js';
import { IdempotencyService } from '../../common/idempotency/idempotency.service.js';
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
      expect(mockQueueAdd).toHaveBeenCalledWith('user.upsert', { projectId, dto });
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
      };

      await service.enqueueBatch('proj-789', '5.6.7.8', dto);

      // Only 2 unique events should be enqueued
      expect(mockQueueAdd).toHaveBeenCalledTimes(2);
    });
  });
});
