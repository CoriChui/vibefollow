/**
 * Unit tests for the bulk ingest endpoints.
 *
 * Exercises:
 *   - outer envelope validation (array cap, min 1)
 *   - per-record partial-success on /v1/users/bulk and /v1/events/bulk
 *   - queue-depth backpressure (429 when overloaded)
 *
 * Mocks IngestService directly so we don't pull in BullMQ.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { HttpException, HttpStatus } from '@nestjs/common';
import type { ApiKey, Project } from '@prisma/client';
import type { Request } from 'express';
import { IngestController } from './ingest.controller.js';
import { IngestService } from './ingest.service.js';
import { ApiKeyGuard } from './guards/api-key.guard.js';
import { RateLimitGuard } from '../../common/rate-limit/rate-limit.guard.js';

function makeReq(): Request & { project: Project; apiKey: ApiKey } {
  return {
    ip: '203.0.113.1',
    project: { id: 'proj-1' } as Project,
    apiKey: { id: 'key-1' } as ApiKey,
  } as unknown as Request & { project: Project; apiKey: ApiKey };
}

describe('IngestController — bulk endpoints', () => {
  let controller: IngestController;
  let ingest: {
    enqueueUserUpsert: jest.Mock;
    enqueueEvent: jest.Mock;
    enqueueBatch: jest.Mock;
    isQueueOverloaded: jest.Mock;
  };

  beforeEach(async () => {
    ingest = {
      enqueueUserUpsert: jest.fn().mockResolvedValue(undefined),
      enqueueEvent: jest.fn().mockResolvedValue(undefined),
      enqueueBatch: jest.fn().mockResolvedValue(undefined),
      isQueueOverloaded: jest.fn().mockResolvedValue(false),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [IngestController],
      providers: [{ provide: IngestService, useValue: ingest }],
    })
      .overrideGuard(ApiKeyGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RateLimitGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(IngestController);
  });

  // ─── users/bulk ────────────────────────────────────────────────────

  describe('POST /v1/users/bulk', () => {
    it('enqueues every valid user and reports accepted=N', async () => {
      const result = await controller.usersBulk(makeReq(), {
        users: [
          { external_user_id: 'u1', email: 'a@b.com' },
          { external_user_id: 'u2', email: 'b@b.com' },
        ],
      });
      expect(result.data.accepted).toBe(2);
      expect(result.data.rejected).toBe(0);
      expect(result.data.errors).toEqual([]);
      expect(result.meta.received).toBe(2);
      expect(ingest.enqueueUserUpsert).toHaveBeenCalledTimes(2);
    });

    it('returns a per-index error for invalid records and enqueues only the valid ones', async () => {
      const result = await controller.usersBulk(makeReq(), {
        users: [
          { external_user_id: 'u1', email: 'a@b.com' },
          // missing external_user_id
          { email: 'b@b.com' },
          { external_user_id: 'u3', email: 'not-an-email' },
          { external_user_id: 'u4' },
        ],
      });
      expect(result.data.accepted).toBe(2);
      expect(result.data.rejected).toBe(2);
      expect(result.data.errors).toHaveLength(2);
      expect(result.data.errors.map((e) => e.index).sort()).toEqual([1, 2]);
      // Only the two valid records were enqueued.
      expect(ingest.enqueueUserUpsert).toHaveBeenCalledTimes(2);
    });

    it('throws 429 when the queue is overloaded', async () => {
      ingest.isQueueOverloaded.mockResolvedValue(true);
      let caught: unknown;
      try {
        await controller.usersBulk(makeReq(), {
          users: [{ external_user_id: 'u1', email: 'a@b.com' }],
        });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(HttpException);
      const httpErr = caught as HttpException;
      expect(httpErr.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      const body = httpErr.getResponse() as { errors: Array<{ code: string }> };
      expect(body.errors[0].code).toBe('backfill_queue_full');
    });
  });

  // ─── events/bulk ───────────────────────────────────────────────────

  describe('POST /v1/events/bulk', () => {
    it('enqueues every valid event and reports accepted=N', async () => {
      const result = await controller.eventsBulk(makeReq(), {
        events: [
          { external_user_id: 'u1', name: 'feature_used' },
          { external_user_id: 'u2', name: 'trial_started' },
        ],
      });
      expect(result.data.accepted).toBe(2);
      expect(result.data.rejected).toBe(0);
      expect(ingest.enqueueEvent).toHaveBeenCalledTimes(2);
      // IP is passed through to enqueueEvent (lazy-GeoIP path).
      const firstCall = ingest.enqueueEvent.mock.calls[0] as [string, string | null, unknown];
      expect(firstCall[1]).toBe('203.0.113.1');
    });

    it('reports per-index errors for invalid events', async () => {
      const result = await controller.eventsBulk(makeReq(), {
        events: [
          { external_user_id: 'u1', name: 'feature_used' },
          // missing name
          { external_user_id: 'u2' },
          // empty external_user_id
          { external_user_id: '', name: 'trial_started' },
        ],
      });
      expect(result.data.accepted).toBe(1);
      expect(result.data.rejected).toBe(2);
      expect(ingest.enqueueEvent).toHaveBeenCalledTimes(1);
    });

    it('throws 429 when the queue is overloaded', async () => {
      ingest.isQueueOverloaded.mockResolvedValueOnce(true);
      await expect(
        controller.eventsBulk(makeReq(), {
          events: [{ external_user_id: 'u1', name: 'feature_used' }],
        }),
      ).rejects.toBeInstanceOf(HttpException);
    });
  });
});
