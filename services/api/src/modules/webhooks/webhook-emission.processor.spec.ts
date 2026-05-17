/**
 * Unit tests for WebhookEmissionProcessor. Prisma, CryptoService, queue, and
 * fetch are all mocked — no network I/O or DB connection. TZ=UTC via jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { WebhookEmissionProcessor, DeliverJobData } from './webhook-emission.processor.js';
import { PrismaService } from '../../database/prisma.service.js';
import { CryptoService } from '../../common/crypto/crypto.service.js';
import { WebhookSigner } from './webhook-signer.service.js';
import {
  MAX_ATTEMPTS,
  RETRY_DELAYS_MS,
  WEBHOOK_DELIVER_JOB_NAME,
  WEBHOOK_EMISSION_QUEUE_NAME,
} from './webhooks.constants.js';

const NOW = new Date('2026-05-17T12:00:00.000Z');
const SECRET_PLAINTEXT = 'whsec_test_secret';
const SECRET_ENCRYPTED = Buffer.from('encrypted-bytes');

function makeDeliveryRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'delivery-1',
    endpointId: 'endpoint-1',
    eventType: 'email.opened',
    payload: { draftId: 'd-1', externalUserId: 'u-1' },
    status: 'pending',
    responseStatus: null,
    responseBody: null,
    attempts: 0,
    nextRetryAt: null,
    deliveredAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    endpoint: {
      id: 'endpoint-1',
      projectId: 'proj-1',
      url: 'https://customer.example.com/hook',
      signingSecret: SECRET_ENCRYPTED,
      events: ['email.opened'],
      status: 'active',
      createdAt: NOW,
      updatedAt: NOW,
      disabledAt: null,
    },
    ...overrides,
  };
}

function makePrisma(row: ReturnType<typeof makeDeliveryRow> | null) {
  return {
    webhookEventDelivery: {
      findUnique: jest.fn().mockResolvedValue(row),
      update: jest.fn().mockResolvedValue({}),
    },
  };
}

function makeQueue() {
  return { add: jest.fn().mockResolvedValue({ id: 'job-1' }) };
}

function makeCrypto(decryptOk = true) {
  return {
    decrypt: decryptOk
      ? jest.fn().mockReturnValue(SECRET_PLAINTEXT)
      : jest.fn().mockImplementation(() => {
          throw new Error('auth tag mismatch');
        }),
    encrypt: jest.fn(),
  };
}

function makeJob(data: DeliverJobData): Job<DeliverJobData> {
  return { data } as unknown as Job<DeliverJobData>;
}

async function build(opts: {
  prisma: ReturnType<typeof makePrisma>;
  queue: ReturnType<typeof makeQueue>;
  crypto?: ReturnType<typeof makeCrypto>;
  fetchImpl: typeof fetch;
}): Promise<WebhookEmissionProcessor> {
  const mod: TestingModule = await Test.createTestingModule({
    providers: [
      WebhookEmissionProcessor,
      { provide: PrismaService, useValue: opts.prisma },
      { provide: CryptoService, useValue: opts.crypto ?? makeCrypto(true) },
      WebhookSigner,
      { provide: getQueueToken(WEBHOOK_EMISSION_QUEUE_NAME), useValue: opts.queue },
      { provide: 'WEBHOOK_FETCH_IMPL', useValue: opts.fetchImpl },
    ],
  }).compile();
  return mod.get(WebhookEmissionProcessor);
}

function mockFetchResponse(status: number, body = ''): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    text: () => Promise.resolve(body),
  } as unknown as Response;
}

describe('WebhookEmissionProcessor', () => {
  beforeEach(() => jest.clearAllMocks());

  it('returns early without HTTP call when delivery row is missing', async () => {
    const prisma = makePrisma(null);
    const queue = makeQueue();
    const fetchImpl = jest.fn();
    const proc = await build({ prisma, queue, fetchImpl: fetchImpl as never });

    const result = await proc.process(makeJob({ deliveryId: 'missing', attempt: 0 }));

    expect(result.status).toBe('failed');
    expect(prisma.webhookEventDelivery.update).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('is idempotent: skips delivered rows without re-POSTing', async () => {
    const row = makeDeliveryRow({ status: 'delivered' });
    const prisma = makePrisma(row);
    const queue = makeQueue();
    const fetchImpl = jest.fn();
    const proc = await build({ prisma, queue, fetchImpl: fetchImpl as never });

    const result = await proc.process(makeJob({ deliveryId: row.id, attempt: 5 }));

    expect(result.status).toBe('delivered');
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(prisma.webhookEventDelivery.update).not.toHaveBeenCalled();
  });

  it('is idempotent: skips failed rows without re-POSTing', async () => {
    const row = makeDeliveryRow({ status: 'failed', attempts: MAX_ATTEMPTS });
    const prisma = makePrisma(row);
    const queue = makeQueue();
    const fetchImpl = jest.fn();
    const proc = await build({ prisma, queue, fetchImpl: fetchImpl as never });

    const result = await proc.process(makeJob({ deliveryId: row.id, attempt: 6 }));

    expect(result.status).toBe('failed');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('marks delivered on 2xx response and records responseStatus + body', async () => {
    const row = makeDeliveryRow();
    const prisma = makePrisma(row);
    const queue = makeQueue();
    const fetchImpl = jest.fn().mockResolvedValue(mockFetchResponse(200, 'ok'));
    const proc = await build({ prisma, queue, fetchImpl: fetchImpl as never });

    const result = await proc.process(makeJob({ deliveryId: row.id, attempt: 0 }));

    expect(result.status).toBe('delivered');
    // First update flips in_flight + attempts=1; second update marks delivered.
    expect(prisma.webhookEventDelivery.update).toHaveBeenCalledTimes(2);
    expect(prisma.webhookEventDelivery.update).toHaveBeenNthCalledWith(2, {
      where: { id: row.id },
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      data: expect.objectContaining({
        status: 'delivered',
        responseStatus: 200,
        responseBody: 'ok',
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        deliveredAt: expect.any(Date),
        nextRetryAt: null,
      }),
    });
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('schedules a retry on 5xx with the correct delay (attempt 1 → 1m)', async () => {
    const row = makeDeliveryRow();
    const prisma = makePrisma(row);
    const queue = makeQueue();
    const fetchImpl = jest.fn().mockResolvedValue(mockFetchResponse(503, 'down'));
    const proc = await build({ prisma, queue, fetchImpl: fetchImpl as never });

    const result = await proc.process(makeJob({ deliveryId: row.id, attempt: 0 }));

    expect(result.status).toBe('pending');
    expect(prisma.webhookEventDelivery.update).toHaveBeenNthCalledWith(2, {
      where: { id: row.id },
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      data: expect.objectContaining({
        status: 'pending',
        responseStatus: 503,
        responseBody: 'down',
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        nextRetryAt: expect.any(Date),
      }),
    });
    expect(queue.add).toHaveBeenCalledWith(
      WEBHOOK_DELIVER_JOB_NAME,
      { deliveryId: row.id, attempt: 1 },
      expect.objectContaining({ delay: RETRY_DELAYS_MS[0], jobId: `${row.id}:1` }),
    );
  });

  it('also retries 4xx responses (v1 treats them as transient)', async () => {
    const row = makeDeliveryRow();
    const prisma = makePrisma(row);
    const queue = makeQueue();
    const fetchImpl = jest.fn().mockResolvedValue(mockFetchResponse(404, 'not found'));
    const proc = await build({ prisma, queue, fetchImpl: fetchImpl as never });

    const result = await proc.process(makeJob({ deliveryId: row.id, attempt: 0 }));

    expect(result.status).toBe('pending');
    expect(queue.add).toHaveBeenCalledWith(
      WEBHOOK_DELIVER_JOB_NAME,
      { deliveryId: row.id, attempt: 1 },
      expect.objectContaining({ delay: RETRY_DELAYS_MS[0] }),
    );
  });

  it('schedules a retry on network error (fetch throws)', async () => {
    const row = makeDeliveryRow();
    const prisma = makePrisma(row);
    const queue = makeQueue();
    const fetchImpl = jest.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    const proc = await build({ prisma, queue, fetchImpl: fetchImpl as never });

    const result = await proc.process(makeJob({ deliveryId: row.id, attempt: 0 }));

    expect(result.status).toBe('pending');
    expect(queue.add).toHaveBeenCalled();
    expect(prisma.webhookEventDelivery.update).toHaveBeenNthCalledWith(2, {
      where: { id: row.id },
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      data: expect.objectContaining({
        status: 'pending',
        responseStatus: null,
        responseBody: 'ECONNREFUSED',
      }),
    });
  });

  it('marks failed when the 6th attempt fails (no more retries)', async () => {
    // attempts=5 on entry; this run is attempt #6, which is MAX_ATTEMPTS.
    const row = makeDeliveryRow({ attempts: MAX_ATTEMPTS - 1 });
    const prisma = makePrisma(row);
    const queue = makeQueue();
    const fetchImpl = jest.fn().mockResolvedValue(mockFetchResponse(500, 'boom'));
    const proc = await build({ prisma, queue, fetchImpl: fetchImpl as never });

    const result = await proc.process(makeJob({ deliveryId: row.id, attempt: MAX_ATTEMPTS - 1 }));

    expect(result.status).toBe('failed');
    expect(prisma.webhookEventDelivery.update).toHaveBeenNthCalledWith(2, {
      where: { id: row.id },
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      data: expect.objectContaining({
        status: 'failed',
        responseStatus: 500,
        nextRetryAt: null,
      }),
    });
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('marks failed when signing-secret decryption fails (unrecoverable)', async () => {
    const row = makeDeliveryRow();
    const prisma = makePrisma(row);
    const queue = makeQueue();
    const fetchImpl = jest.fn();
    const proc = await build({
      prisma,
      queue,
      fetchImpl: fetchImpl as never,
      crypto: makeCrypto(false),
    });

    const result = await proc.process(makeJob({ deliveryId: row.id, attempt: 0 }));

    expect(result.status).toBe('failed');
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(prisma.webhookEventDelivery.update).toHaveBeenLastCalledWith({
      where: { id: row.id },
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      data: expect.objectContaining({
        status: 'failed',
        responseBody: 'signing_secret_decrypt_failed',
      }),
    });
  });

  it('sends the documented headers: signature, event-id, event-type, content-type, user-agent', async () => {
    const row = makeDeliveryRow();
    const prisma = makePrisma(row);
    const queue = makeQueue();
    const fetchImpl = jest.fn().mockResolvedValue(mockFetchResponse(204));
    const proc = await build({ prisma, queue, fetchImpl: fetchImpl as never });

    await proc.process(makeJob({ deliveryId: row.id, attempt: 0 }));

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const callArgs = fetchImpl.mock.calls[0] as [string, RequestInit];
    const [url, init] = callArgs;
    expect(url).toBe('https://customer.example.com/hook');
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers['User-Agent']).toMatch(/^vibefollow-webhooks\//);
    expect(headers['X-Vibefollow-Signature']).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
    expect(headers['X-Vibefollow-Event-Id']).toBe(row.id);
    expect(headers['X-Vibefollow-Event-Type']).toBe('email.opened');
  });

  it('POSTs the wire envelope { type, id, created, data }', async () => {
    const row = makeDeliveryRow();
    const prisma = makePrisma(row);
    const queue = makeQueue();
    const fetchImpl = jest.fn().mockResolvedValue(mockFetchResponse(200));
    const proc = await build({ prisma, queue, fetchImpl: fetchImpl as never });

    await proc.process(makeJob({ deliveryId: row.id, attempt: 0 }));

    // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
    const init = fetchImpl.mock.calls[0][1] as RequestInit;
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body).toEqual({
      type: 'email.opened',
      id: row.id,
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      created: expect.any(Number),
      data: row.payload,
    });
  });

  it('truncates oversized response bodies in the audit log', async () => {
    const row = makeDeliveryRow();
    const prisma = makePrisma(row);
    const queue = makeQueue();
    const giantBody = 'x'.repeat(10_000);
    const fetchImpl = jest.fn().mockResolvedValue(mockFetchResponse(200, giantBody));
    const proc = await build({ prisma, queue, fetchImpl: fetchImpl as never });

    await proc.process(makeJob({ deliveryId: row.id, attempt: 0 }));

    // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
    const updateCall = prisma.webhookEventDelivery.update.mock.calls[1][0] as {
      data: { responseBody: string };
    };
    expect(updateCall.data.responseBody.length).toBe(4096);
  });
});
