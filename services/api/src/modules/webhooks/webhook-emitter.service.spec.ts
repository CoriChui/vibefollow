/**
 * Unit tests for WebhookEmitter. Prisma + Queue are mocked via factory fns;
 * no real database or Redis is touched.
 */

import { BadRequestException } from '@nestjs/common';
import { WebhookEmitter } from './webhook-emitter.service.js';
import {
  WEBHOOK_DELIVER_JOB_NAME,
  WEBHOOK_EMISSION_QUEUE_NAME,
  SUPPORTED_EVENT_TYPES,
} from './webhooks.constants.js';

const PROJECT_ID = 'proj-uuid-1';
const NOW = new Date('2026-05-17T12:00:00.000Z');

function makeEndpoint(id: string, overrides: Record<string, unknown> = {}) {
  return { id, url: `https://customer.example.com/hook/${id}`, ...overrides };
}

function makeDelivery(overrides: Record<string, unknown> = {}) {
  return {
    id: 'delivery-uuid-1',
    endpointId: 'endpoint-1',
    eventType: 'email.opened',
    payload: {},
    status: 'pending',
    responseStatus: null,
    responseBody: null,
    attempts: 0,
    nextRetryAt: null,
    deliveredAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makePrisma(opts: { endpoints?: ReturnType<typeof makeEndpoint>[] }) {
  const created: ReturnType<typeof makeDelivery>[] = [];
  return {
    created,
    client: {
      webhookEndpoint: {
        findMany: jest.fn().mockResolvedValue(opts.endpoints ?? []),
      },
      webhookEventDelivery: {
        create: jest.fn().mockImplementation((args: { data: Record<string, unknown> }) => {
          const row = makeDelivery({
            id: `delivery-${created.length + 1}`,
            endpointId: args.data.endpointId,
            eventType: args.data.eventType,
            payload: args.data.payload,
          });
          created.push(row);
          return Promise.resolve(row);
        }),
      },
    },
  };
}

function makeQueue() {
  return { add: jest.fn().mockResolvedValue({ id: 'job-1' }) };
}

describe('WebhookEmitter', () => {
  it('rejects unsupported event types with BadRequestException', async () => {
    const prisma = makePrisma({ endpoints: [] });
    const queue = makeQueue();
    const emitter = new WebhookEmitter(prisma.client as never, queue as never);

    await expect(
      emitter.emit({
        projectId: PROJECT_ID,

        eventType: 'email.exploded' as unknown as (typeof SUPPORTED_EVENT_TYPES)[number],
        data: {},
      }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.client.webhookEndpoint.findMany).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('returns empty deliveries when no endpoints subscribe', async () => {
    const prisma = makePrisma({ endpoints: [] });
    const queue = makeQueue();
    const emitter = new WebhookEmitter(prisma.client as never, queue as never);

    const result = await emitter.emit({
      projectId: PROJECT_ID,
      eventType: 'email.opened',
      data: { draftId: 'd-1' },
    });

    expect(result.deliveries).toEqual([]);
    expect(prisma.client.webhookEventDelivery.create).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('queries findMany with active status and event/empty-array OR filter', async () => {
    const prisma = makePrisma({ endpoints: [makeEndpoint('ep-1')] });
    const queue = makeQueue();
    const emitter = new WebhookEmitter(prisma.client as never, queue as never);

    await emitter.emit({
      projectId: PROJECT_ID,
      eventType: 'email.opened',
      data: { draftId: 'd-1' },
    });

    expect(prisma.client.webhookEndpoint.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        where: expect.objectContaining({
          projectId: PROJECT_ID,
          status: 'active',
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          OR: expect.arrayContaining([
            { events: { has: 'email.opened' } },
            { events: { equals: [] } },
          ]),
        }),
      }),
    );
  });

  it('creates one delivery row per matching endpoint and enqueues one job each', async () => {
    const prisma = makePrisma({
      endpoints: [makeEndpoint('ep-1'), makeEndpoint('ep-2'), makeEndpoint('ep-3')],
    });
    const queue = makeQueue();
    const emitter = new WebhookEmitter(prisma.client as never, queue as never);

    const data = { draftId: 'd-1', projectId: PROJECT_ID, externalUserId: 'u-1' };
    const result = await emitter.emit({
      projectId: PROJECT_ID,
      eventType: 'email.opened',
      data,
    });

    expect(result.deliveries).toHaveLength(3);
    expect(prisma.client.webhookEventDelivery.create).toHaveBeenCalledTimes(3);
    expect(queue.add).toHaveBeenCalledTimes(3);
  });

  it('persists the data verbatim into the delivery payload column', async () => {
    const prisma = makePrisma({ endpoints: [makeEndpoint('ep-1')] });
    const queue = makeQueue();
    const emitter = new WebhookEmitter(prisma.client as never, queue as never);

    const data = { draftId: 'd-1', url: 'https://example.com/foo' };
    await emitter.emit({ projectId: PROJECT_ID, eventType: 'email.clicked', data });

    expect(prisma.client.webhookEventDelivery.create).toHaveBeenCalledWith({
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      data: expect.objectContaining({
        endpointId: 'ep-1',
        eventType: 'email.clicked',
        payload: data,
        status: 'pending',
        attempts: 0,
      }),
    });
  });

  it('enqueues the deliver job with deliveryId as jobId (de-dupe)', async () => {
    const prisma = makePrisma({ endpoints: [makeEndpoint('ep-1')] });
    const queue = makeQueue();
    const emitter = new WebhookEmitter(prisma.client as never, queue as never);

    await emitter.emit({
      projectId: PROJECT_ID,
      eventType: 'email.opened',
      data: { draftId: 'd-1' },
    });

    expect(queue.add).toHaveBeenCalledWith(
      WEBHOOK_DELIVER_JOB_NAME,
      { deliveryId: 'delivery-1', attempt: 0 },
      expect.objectContaining({ jobId: 'delivery-1' }),
    );
  });

  it('accepts an idempotencyKey arg without enforcing dedup (TODO marker)', async () => {
    const prisma = makePrisma({ endpoints: [makeEndpoint('ep-1')] });
    const queue = makeQueue();
    const emitter = new WebhookEmitter(prisma.client as never, queue as never);

    // Twice with same key — both should create deliveries today, per file-header note.
    await emitter.emit({
      projectId: PROJECT_ID,
      eventType: 'email.opened',
      data: { draftId: 'd-1' },
      idempotencyKey: 'idem-1',
    });
    await emitter.emit({
      projectId: PROJECT_ID,
      eventType: 'email.opened',
      data: { draftId: 'd-1' },
      idempotencyKey: 'idem-1',
    });

    expect(prisma.client.webhookEventDelivery.create).toHaveBeenCalledTimes(2);
  });

  it('exports WEBHOOK_EMISSION_QUEUE_NAME constant', () => {
    expect(WEBHOOK_EMISSION_QUEUE_NAME).toBe('webhook-emission');
  });
});
