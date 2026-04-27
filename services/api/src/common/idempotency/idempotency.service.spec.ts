import { Test, TestingModule } from '@nestjs/testing';
import IORedisMock from 'ioredis-mock';
import type { Redis } from 'ioredis';
import { IdempotencyService } from './idempotency.service.js';
import { hashEvent } from './dedupe-hash.js';
import { REDIS_CLIENT } from '../redis/redis.tokens.js';

describe('IdempotencyService', () => {
  let service: IdempotencyService;
  let redisMock: Redis;

  beforeEach(async () => {
    redisMock = new IORedisMock() as unknown as Redis;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        IdempotencyService,
        { provide: REDIS_CLIENT, useValue: redisMock },
      ],
    }).compile();

    service = module.get<IdempotencyService>(IdempotencyService);
  });

  describe('tryClaim', () => {
    it('returns true on the first call', async () => {
      const result = await service.tryClaim('proj-1', 'hash-abc');
      expect(result).toBe(true);
    });

    it('returns false on immediate second call with same key', async () => {
      await service.tryClaim('proj-1', 'hash-abc');
      const result = await service.tryClaim('proj-1', 'hash-abc');
      expect(result).toBe(false);
    });

    it('different (projectId, dedupeHash) pairs are independent', async () => {
      await service.tryClaim('proj-A', 'hash-1');
      const r2 = await service.tryClaim('proj-B', 'hash-1');
      const r3 = await service.tryClaim('proj-A', 'hash-2');
      expect(r2).toBe(true);
      expect(r3).toBe(true);
    });
  });

  describe('hashEvent (dedupeHash determinism)', () => {
    it('returns the same hash for the same inputs', () => {
      const h1 = hashEvent('user-1', 'signup', '2024-01-01T00:00:00.000Z');
      const h2 = hashEvent('user-1', 'signup', '2024-01-01T00:00:00.000Z');
      expect(h1).toBe(h2);
    });

    it('returns a different hash when externalUserId changes', () => {
      const h1 = hashEvent('user-1', 'signup', '2024-01-01T00:00:00.000Z');
      const h2 = hashEvent('user-2', 'signup', '2024-01-01T00:00:00.000Z');
      expect(h1).not.toBe(h2);
    });

    it('returns a different hash when eventName changes', () => {
      const h1 = hashEvent('user-1', 'signup', '2024-01-01T00:00:00.000Z');
      const h2 = hashEvent('user-1', 'pageview', '2024-01-01T00:00:00.000Z');
      expect(h1).not.toBe(h2);
    });

    it('returns a different hash when occurredAtIso changes', () => {
      const h1 = hashEvent('user-1', 'signup', '2024-01-01T00:00:00.000Z');
      const h2 = hashEvent('user-1', 'signup', '2024-01-02T00:00:00.000Z');
      expect(h1).not.toBe(h2);
    });

    it('returns a 64-character hex string (SHA-256)', () => {
      const hash = hashEvent('user-1', 'signup', '2024-01-01T00:00:00.000Z');
      expect(hash).toHaveLength(64);
      expect(hash).toMatch(/^[0-9a-f]+$/);
    });
  });
});

/**
 * NOTE: The "tryClaim returns true after TTL expires" test is intentionally omitted.
 * ioredis-mock honors EX/NX at insertion time via real system-clock TTLs, but advancing
 * time via jest.useFakeTimers + jest.setSystemTime does NOT expire keys in ioredis-mock
 * (it uses real timers internally). Testing TTL expiry would require real Redis or a
 * custom mock, which is out of scope for this unit test suite.
 */
