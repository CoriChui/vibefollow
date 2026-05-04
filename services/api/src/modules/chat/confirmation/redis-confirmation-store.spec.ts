import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import IORedisMock from 'ioredis-mock';
import type { Redis } from 'ioredis';
import { RedisConfirmationStore } from './redis-confirmation-store.js';
import { REDIS_CLIENT } from '../../../common/redis/redis.tokens.js';
import type { PendingAction } from '@ai-revenue-manager/mcp-tools';

const HMAC_SECRET = 'a-test-secret-that-is-at-least-32-chars-long!!';

function makePendingAction(overrides?: Partial<PendingAction>): PendingAction {
  return {
    toolName: 'af_delete_project',
    args: { projectId: 'proj-123' },
    founderId: 'founder-abc',
    projectId: 'proj-123',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    expiresAt: new Date('2026-01-01T00:01:00.000Z'),
    ...overrides,
  };
}

describe('RedisConfirmationStore', () => {
  let store: RedisConfirmationStore;
  let redisMock: Redis;

  beforeEach(async () => {
    redisMock = new IORedisMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RedisConfirmationStore,
        {
          provide: REDIS_CLIENT,
          useValue: redisMock,
        },
        {
          provide: ConfigService,
          useValue: {
            getOrThrow: (key: string) => {
              if (key === 'CONFIRMATION_HMAC_SECRET') return HMAC_SECRET;
              throw new Error(`Unknown config key: ${key}`);
            },
          },
        },
      ],
    }).compile();

    store = module.get<RedisConfirmationStore>(RedisConfirmationStore);
  });

  describe('create + consume (happy path)', () => {
    it('returns a ConfirmationToken and consume retrieves the PendingAction', async () => {
      const action = makePendingAction();
      const token = await store.create(action);

      expect(token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);

      const result = await store.consume(token);
      expect(result).toEqual(action);
    });
  });

  describe('consume on missing/expired token', () => {
    it('returns null if the token does not exist in Redis', async () => {
      // A valid-HMAC token whose key has already been deleted / never existed
      const action = makePendingAction();
      const token = await store.create(action);
      // Manually delete the key from Redis
      const random = token.split('.')[0];
      await redisMock.del(`chat:confirm:${random}`);

      const result = await store.consume(token);
      expect(result).toBeNull();
    });
  });

  describe('consume with wrong HMAC', () => {
    it('returns null without touching Redis when HMAC does not match', async () => {
      const action = makePendingAction();
      const token = await store.create(action);

      // Tamper with the HMAC portion
      const [random] = token.split('.');
      const tamperedToken = `${random}.badhmacvalue`;

      const delSpy = jest.spyOn(redisMock, 'getdel');

      const result = await store.consume(tamperedToken);
      expect(result).toBeNull();
      expect(delSpy).not.toHaveBeenCalled();
    });
  });

  describe('double-consume', () => {
    it('returns null on the second consume (single-use guarantee)', async () => {
      const action = makePendingAction();
      const token = await store.create(action);

      const first = await store.consume(token);
      expect(first).toEqual(action);

      const second = await store.consume(token);
      expect(second).toBeNull();
    });
  });

  describe('revoke', () => {
    it('removes the token so a subsequent consume returns null', async () => {
      const action = makePendingAction();
      const token = await store.create(action);

      await store.revoke(token);

      const result = await store.consume(token);
      expect(result).toBeNull();
    });

    it('is a no-op if the token is already consumed', async () => {
      const action = makePendingAction();
      const token = await store.create(action);

      await store.consume(token);
      // Should not throw
      await expect(store.revoke(token)).resolves.toBeUndefined();
    });

    it('is a no-op if the token never existed', async () => {
      await expect(store.revoke('nonexistent.fakehmac')).resolves.toBeUndefined();
    });
  });

  describe('malformed tokens', () => {
    it('returns null for a token with no dot separator', async () => {
      const result = await store.consume('nodot');
      expect(result).toBeNull();
    });

    it('returns null for an empty string', async () => {
      const result = await store.consume('');
      expect(result).toBeNull();
    });
  });
});
