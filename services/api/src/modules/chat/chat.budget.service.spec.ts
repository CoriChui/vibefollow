/**
 * Unit tests for ChatBudgetService.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { HttpException, HttpStatus } from '@nestjs/common';
import { ChatBudgetService } from './chat.budget.service.js';
import { PrismaService } from '../../database/prisma.service.js';

// ── Mock factory ──────────────────────────────────────────────────────────────

function makePrismaMock() {
  return {
    chatBudget: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    $transaction: jest.fn(),
  };
}

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('ChatBudgetService', () => {
  let service: ChatBudgetService;
  let prismaMock: ReturnType<typeof makePrismaMock>;

  const FOUNDER_ID = '00000000-0000-4000-8000-000000000001';
  const FREE_CAP = 500_000n;

  // Helper to get current yyyy-MM
  function currentYearMonth(): string {
    return new Date().toISOString().slice(0, 7);
  }

  function currentDayKey(): string {
    return new Date().toISOString().slice(0, 10);
  }

  beforeEach(async () => {
    prismaMock = makePrismaMock();
    jest.clearAllMocks();

    // Default $transaction implementation: run the callback with the mock
    prismaMock.$transaction.mockImplementation((fn: (tx: typeof prismaMock) => Promise<unknown>) =>
      fn(prismaMock),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [ChatBudgetService, { provide: PrismaService, useValue: prismaMock }],
    }).compile();

    service = module.get<ChatBudgetService>(ChatBudgetService);
  });

  // ── preflight ───────────────────────────────────────────────────────────────

  describe('preflight', () => {
    it('allows when no budget row exists (first use)', async () => {
      prismaMock.chatBudget.findUnique.mockResolvedValue(null);
      prismaMock.chatBudget.create.mockResolvedValue({
        yearMonth: currentYearMonth(),
        spentMicroUsd: 0n,
        monthlyCapMicroUsd: FREE_CAP,
      });

      await expect(service.preflight(FOUNDER_ID)).resolves.toBeUndefined();
    });

    it('allows when spend is below cap', async () => {
      prismaMock.chatBudget.findUnique.mockResolvedValue({
        yearMonth: currentYearMonth(),
        spentMicroUsd: 100_000n,
        monthlyCapMicroUsd: FREE_CAP,
      });

      await expect(service.preflight(FOUNDER_ID)).resolves.toBeUndefined();
    });

    it('allows when spend equals cap minus one', async () => {
      prismaMock.chatBudget.findUnique.mockResolvedValue({
        yearMonth: currentYearMonth(),
        spentMicroUsd: FREE_CAP - 1n,
        monthlyCapMicroUsd: FREE_CAP,
      });

      await expect(service.preflight(FOUNDER_ID)).resolves.toBeUndefined();
    });

    it('throws HTTP 429 when spend equals cap', async () => {
      prismaMock.chatBudget.findUnique.mockResolvedValue({
        yearMonth: currentYearMonth(),
        spentMicroUsd: FREE_CAP,
        monthlyCapMicroUsd: FREE_CAP,
      });

      await expect(service.preflight(FOUNDER_ID)).rejects.toThrow(HttpException);
      await expect(service.preflight(FOUNDER_ID)).rejects.toMatchObject({
        status: HttpStatus.TOO_MANY_REQUESTS,
      });
    });

    it('throws HTTP 429 with code cap_exceeded when spent > cap', async () => {
      prismaMock.chatBudget.findUnique.mockResolvedValue({
        yearMonth: currentYearMonth(),
        spentMicroUsd: FREE_CAP + 1n,
        monthlyCapMicroUsd: FREE_CAP,
      });

      let thrown: unknown;
      try {
        await service.preflight(FOUNDER_ID);
      } catch (err) {
        thrown = err;
      }

      expect(thrown).toBeInstanceOf(HttpException);
      const ex = thrown as HttpException;
      const response = ex.getResponse() as { errors: { code: string }[] };
      expect(response.errors[0]?.code).toBe('cap_exceeded');
    });

    it('allows when budget row is from a previous month (new month resets spend)', async () => {
      prismaMock.chatBudget.findUnique.mockResolvedValue({
        yearMonth: '2020-01', // stale month
        spentMicroUsd: FREE_CAP + 1n, // over cap in old month
        monthlyCapMicroUsd: FREE_CAP,
      });

      // Should allow since it's a new month
      await expect(service.preflight(FOUNDER_ID)).resolves.toBeUndefined();
    });

    it('applies free tier cap (500_000 micro-USD) by default', async () => {
      prismaMock.chatBudget.findUnique.mockResolvedValue(null);
      let createdData: Record<string, unknown> | null = null;
      prismaMock.chatBudget.create.mockImplementation(
        ({ data }: { data: Record<string, unknown> }) => {
          createdData = data;
          return Promise.resolve({
            yearMonth: currentYearMonth(),
            spentMicroUsd: 0n,
            monthlyCapMicroUsd: 500_000n,
          });
        },
      );

      await service.preflight(FOUNDER_ID);

      expect(createdData).not.toBeNull();
      expect((createdData as unknown as { monthlyCapMicroUsd: bigint }).monthlyCapMicroUsd).toBe(
        500_000n,
      );
    });
  });

  // ── recordSpend ─────────────────────────────────────────────────────────────

  describe('recordSpend', () => {
    it('creates a new budget row if none exists', async () => {
      prismaMock.chatBudget.findUnique.mockResolvedValue(null);
      prismaMock.chatBudget.create.mockResolvedValue({});

      await service.recordSpend(FOUNDER_ID, 1000);

      expect(prismaMock.chatBudget.create).toHaveBeenCalledTimes(1);
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      const data = prismaMock.chatBudget.create.mock.calls[0][0].data as {
        spentMicroUsd: bigint;
        messagesToday: number;
        founderId: string;
      };
      expect(data.spentMicroUsd).toBe(1000n);
      expect(data.messagesToday).toBe(1);
      expect(data.founderId).toBe(FOUNDER_ID);
    });

    it('increments spentMicroUsd atomically when row exists in same month/day', async () => {
      const dayKey = currentDayKey();
      const yearMonth = currentYearMonth();

      prismaMock.chatBudget.findUnique.mockResolvedValue({
        id: 'budget-1',
        yearMonth,
        messagesDayKey: dayKey,
        messagesToday: 5,
      });
      prismaMock.chatBudget.update.mockResolvedValue({});

      await service.recordSpend(FOUNDER_ID, 2500);

      expect(prismaMock.chatBudget.update).toHaveBeenCalledTimes(1);
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      const updateData = prismaMock.chatBudget.update.mock.calls[0][0].data as {
        spentMicroUsd: { increment: bigint };
        messagesToday: { increment: number };
      };
      expect(updateData.spentMicroUsd).toEqual({ increment: 2500n });
      expect(updateData.messagesToday).toEqual({ increment: 1 });
    });

    it('resets messagesToday when day key rolls over at UTC midnight', async () => {
      const yearMonth = currentYearMonth();

      prismaMock.chatBudget.findUnique.mockResolvedValue({
        id: 'budget-1',
        yearMonth,
        messagesDayKey: '2020-01-01', // stale day
        messagesToday: 99,
      });
      prismaMock.chatBudget.update.mockResolvedValue({});

      await service.recordSpend(FOUNDER_ID, 100);

      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      const updateData = prismaMock.chatBudget.update.mock.calls[0][0].data as {
        messagesToday: number | { increment: number };
        messagesDayKey: string;
      };
      // Should reset to 1 (not increment)
      expect(updateData.messagesToday).toBe(1);
      expect(updateData.messagesDayKey).toBe(currentDayKey());
    });

    it('resets spentMicroUsd and messagesToday when month key rolls over', async () => {
      prismaMock.chatBudget.findUnique.mockResolvedValue({
        id: 'budget-1',
        yearMonth: '2020-01', // stale month
        messagesDayKey: '2020-01-31',
        messagesToday: 50,
      });
      prismaMock.chatBudget.update.mockResolvedValue({});

      await service.recordSpend(FOUNDER_ID, 300);

      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      const updateData = prismaMock.chatBudget.update.mock.calls[0][0].data as {
        spentMicroUsd: bigint | { increment: bigint };
        messagesToday: number | { increment: number };
        yearMonth: string;
      };
      // New month: spentMicroUsd resets to just this cost
      expect(updateData.spentMicroUsd).toBe(300n);
      // New month implies new day too
      expect(updateData.messagesToday).toBe(1);
      expect(updateData.yearMonth).toBe(currentYearMonth());
    });

    it('rounds fractional costMicroUsd to nearest integer', async () => {
      prismaMock.chatBudget.findUnique.mockResolvedValue(null);
      prismaMock.chatBudget.create.mockResolvedValue({});

      await service.recordSpend(FOUNDER_ID, 1500.7);

      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      const data = prismaMock.chatBudget.create.mock.calls[0][0].data as {
        spentMicroUsd: bigint;
      };
      expect(data.spentMicroUsd).toBe(1501n); // Math.round(1500.7)
    });

    it('wraps the update in a $transaction', async () => {
      prismaMock.chatBudget.findUnique.mockResolvedValue({
        id: 'budget-1',
        yearMonth: currentYearMonth(),
        messagesDayKey: currentDayKey(),
        messagesToday: 1,
      });
      prismaMock.chatBudget.update.mockResolvedValue({});

      await service.recordSpend(FOUNDER_ID, 100);

      expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    });
  });
});
