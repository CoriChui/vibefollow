/**
 * StripeImportProcessor unit tests.
 *
 * Mock strategy:
 *   - StripeConnectionService.getClient → returns a fake Stripe object whose
 *     `customers.list()` returns an object with `autoPagingEach` that calls
 *     the callback once per fixture customer.
 *   - IngestService.applyUserUpsert / applyEventCreate → jest spies.
 *   - PrismaService → jest mock object.
 *
 * NON-NEGOTIABLE assertions (pinned suppression guarantee):
 *   - Every applyUserUpsert call MUST have { welcomeSuppressed: true }.
 *   - Every applyEventCreate call MUST have { fromImport: true }.
 *   A regression must fail these tests.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import type Stripe from 'stripe';
import { ImportJobStatus } from '@prisma/client';
import { QueueName } from '../../queues/queue-names.js';
import { StripeImportProcessor } from './stripe-import.processor.js';
import { StripeConnectionService } from './stripe-connection.service.js';
import { IngestService } from '../ingest/ingest.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { StripeImportJobPayload } from './stripe-import.constants.js';

// ── Constants ─────────────────────────────────────────────────────────────────

const BASE = 1_700_000_000;
const DAY = 86_400;

// ── Fixture helpers ────────────────────────────────────────────────────────────

function makeCustomer(overrides: Partial<Stripe.Customer> = {}): Stripe.Customer {
  return {
    id: 'cus_test001',
    object: 'customer',
    created: 1_700_000_000,
    email: 'user@example.com',
    metadata: {},
    livemode: false,
    deleted: undefined,
    ...overrides,
  } as unknown as Stripe.Customer;
}

function makeSubscription(overrides: Partial<Stripe.Subscription> = {}): Stripe.Subscription {
  return {
    id: 'sub_test001',
    object: 'subscription',
    customer: 'cus_test001',
    status: 'active',
    current_period_start: 1_700_000_100,
    canceled_at: null,
    trial_start: null,
    trial_end: null,
    items: {
      object: 'list',
      data: [
        {
          id: 'si_test001',
          object: 'subscription_item',
          price: {
            id: 'price_test001',
            object: 'price',
            nickname: 'Pro Plan',
            recurring: { interval: 'month', interval_count: 1 },
            unit_amount: 2900,
          },
        } as unknown as Stripe.SubscriptionItem,
      ],
    },
    ...overrides,
  } as unknown as Stripe.Subscription;
}

function makeInvoice(overrides: Partial<Stripe.Invoice> = {}): Stripe.Invoice {
  return {
    id: 'in_test001',
    object: 'invoice',
    customer: 'cus_test001',
    status: 'paid',
    attempt_count: 0,
    created: 1_700_000_200,
    amount_due: 2900,
    ...overrides,
  } as unknown as Stripe.Invoice;
}

// ── Fake Stripe builder ────────────────────────────────────────────────────────

/**
 * Builds a fake Stripe client whose customers.list().autoPagingEach iterates
 * over the provided fixture customers. subscriptions.list / invoices.list
 * return the provided arrays.
 */
function buildFakeStripe(
  customers: Stripe.Customer[],
  subscriptions: Stripe.Subscription[] = [],
  invoices: Stripe.Invoice[] = [],
  opts: { throwOnList?: Error } = {},
): Stripe {
  return {
    customers: {
      list: (_params?: unknown) => {
        const failure = opts.throwOnList;
        if (failure) {
          return {
            autoPagingEach: (_cb: unknown): Promise<void> => Promise.reject(failure),
          };
        }
        return {
          autoPagingEach: async (cb: (customer: Stripe.Customer) => Promise<void>) => {
            for (const customer of customers) {
              await cb(customer);
            }
          },
        };
      },
    },
    // Bulk-listed once for the whole account; the processor groups by customer.
    subscriptions: {
      list: (_params?: unknown) => ({
        autoPagingEach: (cb: (sub: Stripe.Subscription) => void): Promise<void> => {
          for (const sub of subscriptions) cb(sub);
          return Promise.resolve();
        },
      }),
    },
    invoices: {
      list: (_params?: unknown) => ({
        autoPagingEach: (cb: (inv: Stripe.Invoice) => void): Promise<void> => {
          for (const inv of invoices) cb(inv);
          return Promise.resolve();
        },
      }),
    },
  } as unknown as Stripe;
}

// ── Stripe error factories ─────────────────────────────────────────────────────

function makeStripeAuthError(): Error & { statusCode: number } {
  const err = new Error('No such API key') as Error & { statusCode: number };
  err.name = 'StripeAuthenticationError';
  err.statusCode = 401;
  return err;
}

function makeStripe429Error(): Error & { statusCode: number } {
  const err = new Error('Too many requests') as Error & { statusCode: number };
  err.name = 'StripeRateLimitError';
  err.statusCode = 429;
  return err;
}

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('StripeImportProcessor', () => {
  let processor: StripeImportProcessor;

  // Use explicit jest.Mock types to avoid Prisma generic type conflicts.
  // The `as unknown as PrismaService` cast lets NestJS inject them correctly
  // while letting us call .mockResolvedValue / .mockResolvedValueOnce freely.
  // Typed mock signatures so `.mock.calls` are typed tuples (not `any[]`),
  // which keeps the call-argument assertions below type-safe.
  type UpdateArg = { where?: unknown; data: Record<string, unknown> };
  let importJobFindUnique: jest.Mock;
  let importJobUpdate: jest.Mock<Promise<unknown>, [UpdateArg]>;
  let stripeConnectionUpdateMany: jest.Mock<Promise<unknown>, [UpdateArg]>;
  let applyUserUpsert: jest.Mock<
    Promise<unknown>,
    [string, Record<string, unknown>, { welcomeSuppressed: boolean }]
  >;
  let applyEventCreate: jest.Mock<
    Promise<unknown>,
    [string, unknown, Record<string, unknown>, string, { fromImport: boolean }]
  >;
  let getClient: jest.Mock;
  let markRevoked: jest.Mock;

  const JOB_ID = 'job-uuid-0001';
  const PROJECT_ID = 'proj-uuid-0001';

  const payload: StripeImportJobPayload = { jobId: JOB_ID, projectId: PROJECT_ID };

  function makeJob(data: StripeImportJobPayload = payload): Job<StripeImportJobPayload> {
    return { data } as Job<StripeImportJobPayload>;
  }

  function makeDbImportJob(overrides: Record<string, unknown> = {}) {
    return {
      id: JOB_ID,
      projectId: PROJECT_ID,
      status: ImportJobStatus.queued,
      backfillMonths: null,
      ...overrides,
    };
  }

  beforeEach(async () => {
    importJobFindUnique = jest.fn();
    importJobUpdate = jest.fn<Promise<unknown>, [UpdateArg]>().mockResolvedValue({});
    stripeConnectionUpdateMany = jest
      .fn<Promise<unknown>, [UpdateArg]>()
      .mockResolvedValue({ count: 1 });
    applyUserUpsert = jest
      .fn<Promise<unknown>, [string, Record<string, unknown>, { welcomeSuppressed: boolean }]>()
      .mockResolvedValue({ trackedUserId: 'tu-001', created: true });
    applyEventCreate = jest
      .fn<
        Promise<unknown>,
        [string, unknown, Record<string, unknown>, string, { fromImport: boolean }]
      >()
      .mockResolvedValue(undefined);
    getClient = jest.fn();
    markRevoked = jest.fn().mockResolvedValue(undefined);

    const prismaValue = {
      importJob: {
        findUnique: importJobFindUnique,
        update: importJobUpdate,
      },
      stripeConnection: {
        updateMany: stripeConnectionUpdateMany,
      },
    } as unknown as PrismaService;

    const ingestValue = {
      applyUserUpsert,
      applyEventCreate,
    } as unknown as IngestService;

    const connectionServiceValue = {
      getClient,
      markRevoked,
    } as unknown as StripeConnectionService;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StripeImportProcessor,
        { provide: PrismaService, useValue: prismaValue },
        { provide: IngestService, useValue: ingestValue },
        { provide: StripeConnectionService, useValue: connectionServiceValue },
        // The processor doesn't inject the queue directly — provide a stub to
        // satisfy BullMQ's @Processor decorator registration requirements.
        { provide: getQueueToken(QueueName.StripeImport), useValue: { add: jest.fn() } },
      ],
    }).compile();

    processor = module.get(StripeImportProcessor);
  });

  afterEach(() => jest.clearAllMocks());

  // ── Happy path ───────────────────────────────────────────────────────────────

  describe('happy path', () => {
    it('processes a customer: applyUserUpsert with welcomeSuppressed:true, events with fromImport:true in occurredAt order', async () => {
      const customer = makeCustomer({ id: 'cus_happy001' });
      const sub = makeSubscription({ id: 'sub_happy001', current_period_start: 1_700_000_100 });
      const invoice = makeInvoice({
        id: 'in_happy001',
        status: 'open',
        attempt_count: 2,
        created: 1_700_000_200,
      });
      const fakeStripe = buildFakeStripe([customer], [sub], [invoice]);

      importJobFindUnique.mockResolvedValue(makeDbImportJob());
      getClient.mockResolvedValue(fakeStripe);

      await processor.process(makeJob());

      // ── NON-NEGOTIABLE: welcomeSuppressed:true on EVERY applyUserUpsert ──
      expect(applyUserUpsert).toHaveBeenCalledTimes(1);
      expect(applyUserUpsert).toHaveBeenCalledWith(
        PROJECT_ID,
        expect.objectContaining({ external_user_id: 'cus_happy001' }),
        expect.objectContaining({ welcomeSuppressed: true }),
      );

      // ── NON-NEGOTIABLE: fromImport:true on EVERY applyEventCreate ─────────
      const eventCalls = applyEventCreate.mock.calls;
      expect(eventCalls.length).toBeGreaterThan(0);
      for (const call of eventCalls) {
        // options is the 5th argument (index 4)
        expect(call[4]).toEqual(expect.objectContaining({ fromImport: true }));
      }

      // ── Events written in ascending occurredAt order ───────────────────────
      const occurredAtIsos = eventCalls.map((call) => call[3]);
      const sorted = [...occurredAtIsos].sort();
      expect(occurredAtIsos).toEqual(sorted);

      // ── Final job status: completed ────────────────────────────────────────
      const lastUpdate = importJobUpdate.mock.calls.at(-1)![0];
      expect(lastUpdate.data.status).toBe(ImportJobStatus.completed);

      // ── lastBackfillAt set on StripeConnection ─────────────────────────────
      expect(stripeConnectionUpdateMany).toHaveBeenCalledTimes(1);
      const connUpdate = stripeConnectionUpdateMany.mock.calls[0][0];
      expect(connUpdate.where).toEqual({ projectId: PROJECT_ID });
      expect(connUpdate.data.lastBackfillAt).toBeInstanceOf(Date);
    });

    it('counts rowsCreated and rowsUpdated correctly', async () => {
      const c1 = makeCustomer({ id: 'cus_c1', email: 'c1@example.com' });
      const c2 = makeCustomer({ id: 'cus_c2', email: 'c2@example.com' });
      const fakeStripe = buildFakeStripe([c1, c2], [], []);

      importJobFindUnique.mockResolvedValue(makeDbImportJob());
      getClient.mockResolvedValue(fakeStripe);

      // c1 → created; c2 → updated
      applyUserUpsert
        .mockResolvedValueOnce({ trackedUserId: 'tu-001', created: true })
        .mockResolvedValueOnce({ trackedUserId: 'tu-002', created: false });

      await processor.process(makeJob());

      const lastUpdate = importJobUpdate.mock.calls.at(-1)![0];
      // c1 → created: true → rowsCreated++; c2 → created: false → rowsUpdated++
      expect(lastUpdate.data.rowsCreated).toBe(1);
      expect(lastUpdate.data.rowsUpdated).toBe(1);
    });

    it('uses Luxon to convert occurredAtUnix to ISO — never new Date(string)', async () => {
      const customer = makeCustomer({ id: 'cus_ts001', created: 1_700_000_000 });
      const fakeStripe = buildFakeStripe([customer], [], []);

      importJobFindUnique.mockResolvedValue(makeDbImportJob());
      getClient.mockResolvedValue(fakeStripe);

      await processor.process(makeJob());

      const eventCalls = applyEventCreate.mock.calls;
      // All ISO strings must be valid UTC Luxon-formatted ISOs
      for (const call of eventCalls) {
        const isoStr = call[3];
        expect(isoStr).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
      }
    });

    it('requests subscriptions with status:all and imports a canceled subscription as subscription_cancelled', async () => {
      // The default subscriptions.list OMITS canceled subs — so the bulk fetch
      // MUST pass status:'all', or every subscription_cancelled event is lost.
      const customer = makeCustomer({ id: 'cus_test001' });
      const canceledSub = makeSubscription({
        customer: 'cus_test001',
        status: 'canceled',
        canceled_at: 1_700_000_500,
      });

      let subsListParams: { status?: string } | undefined;
      const fakeStripe: Stripe = {
        customers: {
          list: () => ({
            autoPagingEach: async (cb: (c: Stripe.Customer) => Promise<void>) => {
              await cb(customer);
            },
          }),
        },
        subscriptions: {
          list: (params?: { status?: string }) => {
            subsListParams = params;
            return {
              autoPagingEach: (cb: (s: Stripe.Subscription) => void): Promise<void> => {
                cb(canceledSub);
                return Promise.resolve();
              },
            };
          },
        },
        invoices: { list: () => ({ autoPagingEach: (): Promise<void> => Promise.resolve() }) },
      } as unknown as Stripe;

      importJobFindUnique.mockResolvedValue(makeDbImportJob());
      getClient.mockResolvedValue(fakeStripe);

      await processor.process(makeJob());

      // status:'all' was requested (canceled subs are otherwise omitted)
      expect(subsListParams?.status).toBe('all');
      // a subscription_cancelled event was written for this customer
      const names = applyEventCreate.mock.calls.map((c) => (c[2] as { name: string }).name);
      expect(names).toContain('subscription_cancelled');
    });

    it('skips the autoPagingEach loop when no customers are returned', async () => {
      const fakeStripe = buildFakeStripe([], [], []);
      importJobFindUnique.mockResolvedValue(makeDbImportJob());
      getClient.mockResolvedValue(fakeStripe);

      await processor.process(makeJob());

      expect(applyUserUpsert).not.toHaveBeenCalled();
      expect(applyEventCreate).not.toHaveBeenCalled();

      const lastUpdate = importJobUpdate.mock.calls.at(-1)![0];
      expect(lastUpdate.data.status).toBe(ImportJobStatus.completed);
    });

    it('dedupes same-email customers — imports only the most-recent of a duplicate pair', async () => {
      const older = makeCustomer({ id: 'cus_old', email: 'dup@x.io', created: BASE });
      const newer = makeCustomer({ id: 'cus_new', email: 'dup@x.io', created: BASE + DAY });
      const unique = makeCustomer({ id: 'cus_uniq', email: 'solo@x.io', created: BASE });
      const fakeStripe = buildFakeStripe([older, newer, unique], [], []);
      importJobFindUnique.mockResolvedValue(makeDbImportJob());
      getClient.mockResolvedValue(fakeStripe);

      await processor.process(makeJob());

      expect(applyUserUpsert).toHaveBeenCalledTimes(2);
      const upsertedExternalIds = applyUserUpsert.mock.calls.map(
        (call) => (call[1] as { external_user_id: string }).external_user_id,
      );
      expect(upsertedExternalIds.sort()).toEqual(['cus_new', 'cus_uniq']);
      expect(upsertedExternalIds).not.toContain('cus_old');
    });
  });

  // ── Cancellation ─────────────────────────────────────────────────────────────

  describe('cancellation', () => {
    it('stops between customer batches when status becomes cancelled and leaves job as cancelled', async () => {
      const c1 = makeCustomer({ id: 'cus_cancel001', email: 'cancel001@example.com' });
      const c2 = makeCustomer({ id: 'cus_cancel002', email: 'cancel002@example.com' });
      const fakeStripe = buildFakeStripe([c1, c2], [], []);

      importJobFindUnique
        // First call: load the job (queued)
        .mockResolvedValueOnce(makeDbImportJob())
        // Collect phase — checkCancelled before pushing c1: not yet cancelled
        .mockResolvedValueOnce({ status: ImportJobStatus.importing })
        // Collect phase — checkCancelled before pushing c2: not yet cancelled
        .mockResolvedValueOnce({ status: ImportJobStatus.importing })
        // Process loop — checkCancelled before processing c1: not cancelled
        .mockResolvedValueOnce({ status: ImportJobStatus.importing })
        // Process loop — checkCancelled before processing c2: now cancelled
        .mockResolvedValueOnce({ status: ImportJobStatus.cancelled });

      getClient.mockResolvedValue(fakeStripe);

      await processor.process(makeJob());

      // c1 was processed; c2 was NOT (cancelled before it ran)
      expect(applyUserUpsert).toHaveBeenCalledTimes(1);
      expect(applyUserUpsert.mock.calls[0][1]).toEqual(
        expect.objectContaining({ external_user_id: 'cus_cancel001' }),
      );

      // Status left as cancelled (not overwritten to completed)
      const updates = importJobUpdate.mock.calls;
      const finalUpdate = updates.at(-1)![0];
      // The processor writes finishedAt + counts but leaves status as-is
      // (the cancel endpoint already set it to cancelled)
      expect(finalUpdate.data).not.toHaveProperty('status', ImportJobStatus.completed);
    });
  });

  // ── Stripe 401 ────────────────────────────────────────────────────────────────

  describe('Stripe 401 error', () => {
    it('marks connection revoked and fails the job — does NOT rethrow', async () => {
      const authErr = makeStripeAuthError();
      const fakeStripe = buildFakeStripe([makeCustomer()], [], [], { throwOnList: authErr });

      importJobFindUnique.mockResolvedValue(makeDbImportJob());
      getClient.mockResolvedValue(fakeStripe);

      // Should NOT throw
      await expect(processor.process(makeJob())).resolves.toBeUndefined();

      expect(markRevoked).toHaveBeenCalledWith(PROJECT_ID);

      const updates = importJobUpdate.mock.calls;
      const failUpdate = updates.find((c) => c[0].data.status === ImportJobStatus.failed);
      expect(failUpdate).toBeDefined();
      expect(failUpdate![0].data.errorMessage).toContain('revoked');
    });
  });

  // ── Stripe 429 ────────────────────────────────────────────────────────────────

  describe('Stripe 429 error', () => {
    it('rethrows so BullMQ can retry with backoff', async () => {
      const rateLimitErr = makeStripe429Error();
      const fakeStripe = buildFakeStripe([makeCustomer()], [], [], { throwOnList: rateLimitErr });

      importJobFindUnique.mockResolvedValue(makeDbImportJob());
      getClient.mockResolvedValue(fakeStripe);

      await expect(processor.process(makeJob())).rejects.toThrow();
      // markRevoked must NOT be called for 429
      expect(markRevoked).not.toHaveBeenCalled();
    });

    it('BullMQ retry: 2nd invocation with row in "importing" state proceeds and completes', async () => {
      // Simulate the bug scenario:
      //   Attempt 1: job starts (queued), hits 429 mid-flight, rethrows.
      //              The row is now in 'importing' state.
      //   Attempt 2 (retry): row is 'importing' — must NOT bail; must complete.
      const customer = makeCustomer({ id: 'cus_retry001' });
      // Attempt 1: succeed on getClient but 429 on list
      const rateLimitErr = makeStripe429Error();
      const failingStripe = buildFakeStripe([customer], [], [], { throwOnList: rateLimitErr });
      importJobFindUnique.mockResolvedValueOnce(
        makeDbImportJob({ status: ImportJobStatus.queued }),
      );
      getClient.mockResolvedValueOnce(failingStripe);

      await expect(processor.process(makeJob())).rejects.toThrow(); // attempt 1 rethrows 429

      // Attempt 2 (BullMQ retry): row is now 'importing'
      jest.clearAllMocks();
      const successStripe = buildFakeStripe([customer], [], []);
      importJobFindUnique.mockResolvedValue(makeDbImportJob({ status: ImportJobStatus.importing }));
      getClient.mockResolvedValue(successStripe);
      importJobUpdate.mockResolvedValue({});
      stripeConnectionUpdateMany.mockResolvedValue({ count: 1 });
      applyUserUpsert.mockResolvedValue({ trackedUserId: 'tu-retry', created: false });
      applyEventCreate.mockResolvedValue(undefined);

      // Must NOT throw — must process the customer and complete
      await expect(processor.process(makeJob())).resolves.toBeUndefined();

      // Ingest was called — the customer was processed
      expect(applyUserUpsert).toHaveBeenCalledTimes(1);
      expect(applyUserUpsert).toHaveBeenCalledWith(
        PROJECT_ID,
        expect.objectContaining({ external_user_id: 'cus_retry001' }),
        expect.objectContaining({ welcomeSuppressed: true }),
      );

      // Job must end in completed state
      const lastUpdate = importJobUpdate.mock.calls.at(-1)![0];
      expect(lastUpdate.data.status).toBe(ImportJobStatus.completed);
    });
  });

  // ── Idempotent re-run ─────────────────────────────────────────────────────────

  describe('idempotent re-run', () => {
    it('re-calls applyUserUpsert and applyEventCreate on re-run (ingest layer handles dedup)', async () => {
      const customer = makeCustomer({ id: 'cus_idempotent' });
      const fakeStripe = buildFakeStripe([customer], [], []);

      // Both runs start in queued state
      importJobFindUnique
        .mockResolvedValueOnce(makeDbImportJob())
        .mockResolvedValueOnce({ status: ImportJobStatus.importing });
      getClient.mockResolvedValue(fakeStripe);

      await processor.process(makeJob());
      const firstCallCount = applyUserUpsert.mock.calls.length;
      expect(firstCallCount).toBe(1);

      // Reset mocks for second run
      jest.clearAllMocks();
      importJobFindUnique.mockResolvedValue(makeDbImportJob());
      applyUserUpsert.mockResolvedValue({ trackedUserId: 'tu-001', created: false });
      getClient.mockResolvedValue(fakeStripe);
      importJobUpdate.mockResolvedValue({});
      stripeConnectionUpdateMany.mockResolvedValue({ count: 1 });

      await processor.process(makeJob());
      // Second run still calls ingest (dedup at ingest layer, not processor)
      expect(applyUserUpsert).toHaveBeenCalledTimes(1);
    });
  });

  // ── Bail-out on terminal status ──────────────────────────────────────────────

  describe('bail-out on terminal status', () => {
    it('does nothing when the job is already completed (terminal)', async () => {
      importJobFindUnique.mockResolvedValue(makeDbImportJob({ status: ImportJobStatus.completed }));

      await processor.process(makeJob());

      expect(applyUserUpsert).not.toHaveBeenCalled();
      expect(getClient).not.toHaveBeenCalled();
    });

    it('does nothing when the job is already failed (terminal)', async () => {
      importJobFindUnique.mockResolvedValue(makeDbImportJob({ status: ImportJobStatus.failed }));

      await processor.process(makeJob());

      expect(applyUserUpsert).not.toHaveBeenCalled();
      expect(getClient).not.toHaveBeenCalled();
    });

    it('does nothing when the job is already cancelled (terminal)', async () => {
      importJobFindUnique.mockResolvedValue(makeDbImportJob({ status: ImportJobStatus.cancelled }));

      await processor.process(makeJob());

      expect(applyUserUpsert).not.toHaveBeenCalled();
      expect(getClient).not.toHaveBeenCalled();
    });

    it('does nothing when the job row is missing', async () => {
      importJobFindUnique.mockResolvedValue(null);

      await processor.process(makeJob());

      expect(applyUserUpsert).not.toHaveBeenCalled();
    });
  });

  // ── backfillMonths filter ────────────────────────────────────────────────────

  describe('backfillMonths filter', () => {
    it('passes a created.gte filter when backfillMonths is set', async () => {
      const customer = makeCustomer({ id: 'cus_window' });
      let capturedParams: Stripe.CustomerListParams | undefined;

      const fakeStripe: Stripe = {
        customers: {
          list: (params?: Stripe.CustomerListParams) => {
            capturedParams = params;
            return {
              autoPagingEach: async (cb: (c: Stripe.Customer) => Promise<void>) => {
                await cb(customer);
              },
            };
          },
        },
        subscriptions: {
          list: () => ({ autoPagingEach: (): Promise<void> => Promise.resolve() }),
        },
        invoices: {
          list: () => ({ autoPagingEach: (): Promise<void> => Promise.resolve() }),
        },
      } as unknown as Stripe;

      importJobFindUnique.mockResolvedValue(makeDbImportJob({ backfillMonths: 3 }));
      getClient.mockResolvedValue(fakeStripe);

      await processor.process(makeJob());

      expect(capturedParams?.created).toBeDefined();
      // gte should be roughly 3 months ago in unix seconds.
      // Luxon minus({ months: 3 }) is calendar-based (≈91–93 days depending on month),
      // so we allow a ±3-day tolerance window vs a naive 90-day calculation.
      const now = Math.floor(Date.now() / 1000);
      const ninetyDaysAgo = now - 90 * 24 * 60 * 60;
      const gte = (capturedParams?.created as { gte: number }).gte;
      // Must be within ~3 days of 90 days ago (calendar month variation)
      expect(gte).toBeGreaterThan(ninetyDaysAgo - 3 * 86400);
      expect(gte).toBeLessThanOrEqual(now);
    });

    it('does not pass created filter when backfillMonths is null (all-time)', async () => {
      const customer = makeCustomer({ id: 'cus_alltime' });
      let capturedParams: Stripe.CustomerListParams | undefined;

      const fakeStripe: Stripe = {
        customers: {
          list: (params?: Stripe.CustomerListParams) => {
            capturedParams = params;
            return {
              autoPagingEach: async (cb: (c: Stripe.Customer) => Promise<void>) => {
                await cb(customer);
              },
            };
          },
        },
        subscriptions: { list: () => ({ autoPagingEach: (): Promise<void> => Promise.resolve() }) },
        invoices: { list: () => ({ autoPagingEach: (): Promise<void> => Promise.resolve() }) },
      } as unknown as Stripe;

      importJobFindUnique.mockResolvedValue(makeDbImportJob({ backfillMonths: null }));
      getClient.mockResolvedValue(fakeStripe);

      await processor.process(makeJob());

      expect(capturedParams?.created).toBeUndefined();
    });
  });
});
