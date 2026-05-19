import type { ConfigService } from '@nestjs/config';
import type { Env } from '@ai-revenue-manager/shared';
import {
  UsageThresholdNotifierService,
  USAGE_THRESHOLDS,
} from './usage-threshold-notifier.service.js';
import type { PrismaService } from '../../database/prisma.service.js';
import type { PostmarkApiClient } from '../email-domains/clients/postmark-api.client.js';

function makePrismaMock(opts: { existing?: boolean; createThrows?: boolean } = {}) {
  return {
    billingNotification: {
      findUnique: jest.fn().mockResolvedValue(opts.existing ? { id: 'existing' } : null),
      create: jest.fn().mockImplementation(() => {
        if (opts.createThrows) {
          const err = new Error('unique violation') as Error & { code: string };
          err.code = 'P2002';
          return Promise.reject(err);
        }
        return Promise.resolve({});
      }),
    },
  } as unknown as PrismaService;
}

function makePostmarkMock(opts: { fails?: boolean } = {}) {
  return {
    sendEmail: jest.fn().mockImplementation(() => {
      if (opts.fails) return Promise.reject(new Error('postmark down'));
      return Promise.resolve({ messageId: 'msg_1', to: 'x@y.com', submittedAt: '2026-05-20' });
    }),
  } as unknown as PostmarkApiClient;
}

function makeConfig(from: string | undefined): ConfigService<Env, true> {
  return { get: () => from } as unknown as ConfigService<Env, true>;
}
const okFrom = 'noreply@vibefollow.com';

const baseInput = {
  founderId: 'f1',
  founderEmail: 'founder@x.com',
  founderName: 'Alice',
  yearMonth: '2026-05',
};

describe('UsageThresholdNotifierService', () => {
  describe('threshold picking', () => {
    it('picks highest crossed threshold (110 over 100 over 80)', async () => {
      const prisma = makePrismaMock();
      const postmark = makePostmarkMock();
      const notifier = new UsageThresholdNotifierService(prisma, postmark, makeConfig(okFrom));
      // startup cap is 500 — 600 = 120%, crosses all three
      const fired = await notifier.notifyIfCrossed({
        ...baseInput,
        plan: 'startup',
        pooledUsers: 600,
      });
      expect(fired).toBe(110);
      expect(postmark.sendEmail).toHaveBeenCalledTimes(1);
    });

    it('picks 100 when usage is exactly 100% of cap', async () => {
      const notifier = new UsageThresholdNotifierService(
        makePrismaMock(),
        makePostmarkMock(),
        makeConfig(okFrom),
      );
      const fired = await notifier.notifyIfCrossed({
        ...baseInput,
        plan: 'startup',
        pooledUsers: 500,
      });
      expect(fired).toBe(100);
    });

    it('picks 80 when usage is exactly 80%', async () => {
      const notifier = new UsageThresholdNotifierService(
        makePrismaMock(),
        makePostmarkMock(),
        makeConfig(okFrom),
      );
      const fired = await notifier.notifyIfCrossed({
        ...baseInput,
        plan: 'startup',
        pooledUsers: 400,
      });
      expect(fired).toBe(80);
    });

    it('returns null when below 80%', async () => {
      const postmark = makePostmarkMock();
      const notifier = new UsageThresholdNotifierService(
        makePrismaMock(),
        postmark,
        makeConfig(okFrom),
      );
      const fired = await notifier.notifyIfCrossed({
        ...baseInput,
        plan: 'startup',
        pooledUsers: 399, // 79.8%
      });
      expect(fired).toBeNull();
      expect(postmark.sendEmail).not.toHaveBeenCalled();
    });
  });

  describe('plan eligibility', () => {
    it('skips trial founders (no cap to evaluate)', async () => {
      // trial cap is 500 but trial founders are filtered out at the processor
      // level. The notifier itself doesn't reject by plan — it only rejects
      // when cap is non-finite or zero. Verify that path.
      const postmark = makePostmarkMock();
      const notifier = new UsageThresholdNotifierService(
        makePrismaMock(),
        postmark,
        makeConfig(okFrom),
      );
      const fired = await notifier.notifyIfCrossed({
        ...baseInput,
        plan: 'enterprise',
        pooledUsers: 100_000,
      });
      expect(fired).toBeNull();
      expect(postmark.sendEmail).not.toHaveBeenCalled();
    });
  });

  describe('idempotency', () => {
    it('skips when notification row already exists', async () => {
      const prisma = makePrismaMock({ existing: true });
      const postmark = makePostmarkMock();
      const notifier = new UsageThresholdNotifierService(prisma, postmark, makeConfig(okFrom));
      const fired = await notifier.notifyIfCrossed({
        ...baseInput,
        plan: 'startup',
        pooledUsers: 600,
      });
      expect(fired).toBeNull();
      expect(postmark.sendEmail).not.toHaveBeenCalled();
    });

    it('handles UNIQUE-violation race-loss (concurrent worker won) gracefully', async () => {
      const prisma = makePrismaMock({ createThrows: true });
      const postmark = makePostmarkMock();
      const notifier = new UsageThresholdNotifierService(prisma, postmark, makeConfig(okFrom));
      const fired = await notifier.notifyIfCrossed({
        ...baseInput,
        plan: 'startup',
        pooledUsers: 600,
      });
      expect(fired).toBeNull();
      expect(postmark.sendEmail).not.toHaveBeenCalled();
    });
  });

  describe('missing config', () => {
    it('returns null without sending when EMAIL_FROM_FALLBACK is unset', async () => {
      const postmark = makePostmarkMock();
      const notifier = new UsageThresholdNotifierService(
        makePrismaMock(),
        postmark,
        makeConfig(undefined),
      );
      const fired = await notifier.notifyIfCrossed({
        ...baseInput,
        plan: 'startup',
        pooledUsers: 600,
      });
      expect(fired).toBeNull();
      expect(postmark.sendEmail).not.toHaveBeenCalled();
    });
  });

  describe('postmark failure', () => {
    it('leaves the notification row but throws when send fails', async () => {
      const prisma = makePrismaMock();
      const postmark = makePostmarkMock({ fails: true });
      const notifier = new UsageThresholdNotifierService(prisma, postmark, makeConfig(okFrom));
      await expect(
        notifier.notifyIfCrossed({ ...baseInput, plan: 'startup', pooledUsers: 600 }),
      ).rejects.toThrow('postmark down');
      // Row was created BEFORE the throw — we don't roll back on purpose
      expect((prisma.billingNotification.create as jest.Mock).mock.calls.length).toBe(1);
    });
  });

  describe('thresholds export', () => {
    it('exports the canonical [80, 100, 110] list', () => {
      expect([...USAGE_THRESHOLDS]).toEqual([80, 100, 110]);
    });
  });
});
