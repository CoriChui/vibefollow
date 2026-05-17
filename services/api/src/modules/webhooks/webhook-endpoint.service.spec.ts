/**
 * Unit tests for WebhookEndpointService. PrismaService, CryptoService,
 * ProjectsService, and the BullMQ queue are all mocked.
 */

import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { WebhookEndpointService } from './webhook-endpoint.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { CryptoService } from '../../common/crypto/crypto.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { WEBHOOK_EMISSION_QUEUE_NAME } from './webhooks.constants.js';

const NOW = new Date('2026-05-17T12:00:00.000Z');
const FOUNDER_ID = 'founder-1';
const PROJECT_ID = 'proj-1';
const ENDPOINT_ID = 'endpoint-1';

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: ENDPOINT_ID,
    projectId: PROJECT_ID,
    url: 'https://customer.example.com/hook',
    signingSecret: Buffer.from('encrypted-bytes'),
    events: ['email.opened'],
    status: 'active',
    createdAt: NOW,
    updatedAt: NOW,
    disabledAt: null,
    ...overrides,
  };
}

function makeDeliveryRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'delivery-1',
    endpointId: ENDPOINT_ID,
    eventType: 'email.opened',
    payload: {},
    status: 'failed',
    responseStatus: 500,
    responseBody: 'error',
    attempts: 6,
    nextRetryAt: null,
    deliveredAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

const mockPrisma = {
  webhookEndpoint: {
    findMany: jest.fn(),
    findFirst: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  },
  webhookEventDelivery: {
    findMany: jest.fn(),
    findFirst: jest.fn(),
    update: jest.fn(),
    count: jest.fn(),
  },
};

const mockProjects = {
  getOwned: jest.fn(),
};

const mockCrypto = {
  encrypt: jest.fn().mockReturnValue(Buffer.from('encrypted-bytes')),
  decrypt: jest.fn(),
};

const mockQueue = { add: jest.fn().mockResolvedValue({ id: 'job-1' }) };

async function build(): Promise<WebhookEndpointService> {
  const mod: TestingModule = await Test.createTestingModule({
    providers: [
      WebhookEndpointService,
      { provide: PrismaService, useValue: mockPrisma },
      { provide: CryptoService, useValue: mockCrypto },
      { provide: ProjectsService, useValue: mockProjects },
      { provide: getQueueToken(WEBHOOK_EMISSION_QUEUE_NAME), useValue: mockQueue },
    ],
  }).compile();
  return mod.get(WebhookEndpointService);
}

describe('WebhookEndpointService', () => {
  let service: WebhookEndpointService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockProjects.getOwned.mockResolvedValue({ id: PROJECT_ID });
    service = await build();
  });

  describe('list()', () => {
    it('calls projects.getOwned() first (tenant guard)', async () => {
      mockPrisma.webhookEndpoint.findMany.mockResolvedValue([makeRow()]);
      await service.list(FOUNDER_ID, PROJECT_ID);
      expect(mockProjects.getOwned).toHaveBeenCalledWith(FOUNDER_ID, PROJECT_ID);
    });

    it('strips signingSecret from every row', async () => {
      mockPrisma.webhookEndpoint.findMany.mockResolvedValue([makeRow(), makeRow({ id: 'ep-2' })]);
      const rows = await service.list(FOUNDER_ID, PROJECT_ID);
      for (const r of rows) {
        expect(r).not.toHaveProperty('signingSecret');
      }
    });

    it('propagates project-not-owned via projects.getOwned', async () => {
      mockProjects.getOwned.mockRejectedValueOnce(new NotFoundException('Project not found'));
      await expect(service.list(FOUNDER_ID, 'other-proj')).rejects.toThrow(NotFoundException);
      expect(mockPrisma.webhookEndpoint.findMany).not.toHaveBeenCalled();
    });
  });

  describe('create()', () => {
    it('rejects non-https URLs', async () => {
      await expect(
        service.create(FOUNDER_ID, PROJECT_ID, { url: 'http://insecure.test/hook' }),
      ).rejects.toThrow(BadRequestException);
      expect(mockPrisma.webhookEndpoint.create).not.toHaveBeenCalled();
    });

    it('rejects unsupported event types loudly', async () => {
      await expect(
        service.create(FOUNDER_ID, PROJECT_ID, {
          url: 'https://x.test/hook',
          events: ['email.opened', 'email.exploded'],
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('encrypts the secret and returns the one-time plaintext on the response', async () => {
      const created = makeRow({ events: [] });
      mockPrisma.webhookEndpoint.create.mockResolvedValue(created);

      const result = await service.create(FOUNDER_ID, PROJECT_ID, {
        url: 'https://x.test/hook',
      });

      expect(mockCrypto.encrypt).toHaveBeenCalledTimes(1);
      const plaintext = (mockCrypto.encrypt.mock.calls[0] as [string])[0];
      expect(plaintext).toMatch(/^whsec_[0-9a-f]{64}$/);
      expect(result.signingSecret).toBe(plaintext);
      // Public row has no encrypted bytes field
      expect(result).not.toHaveProperty('signingSecret', Buffer.from('encrypted-bytes'));
    });

    it('stores empty events array when input omits events', async () => {
      mockPrisma.webhookEndpoint.create.mockResolvedValue(makeRow({ events: [] }));
      await service.create(FOUNDER_ID, PROJECT_ID, { url: 'https://x.test/hook' });
      expect(mockPrisma.webhookEndpoint.create).toHaveBeenCalledWith({
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({ events: [] }),
      });
    });

    it('deduplicates the events list', async () => {
      mockPrisma.webhookEndpoint.create.mockResolvedValue(
        makeRow({ events: ['email.opened', 'email.clicked'] }),
      );
      await service.create(FOUNDER_ID, PROJECT_ID, {
        url: 'https://x.test/hook',
        events: ['email.opened', 'email.opened', 'email.clicked'],
      });
      expect(mockPrisma.webhookEndpoint.create).toHaveBeenCalledWith({
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({ events: ['email.opened', 'email.clicked'] }),
      });
    });
  });

  describe('update()', () => {
    it('throws 404 when endpoint not found in project (cross-tenant safe)', async () => {
      mockPrisma.webhookEndpoint.findFirst.mockResolvedValue(null);
      await expect(
        service.update(FOUNDER_ID, PROJECT_ID, ENDPOINT_ID, { url: 'https://y.test/hook' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('stamps disabledAt when transitioning active → disabled', async () => {
      mockPrisma.webhookEndpoint.findFirst.mockResolvedValue(makeRow({ status: 'active' }));
      mockPrisma.webhookEndpoint.update.mockResolvedValue(makeRow({ status: 'disabled' }));

      await service.update(FOUNDER_ID, PROJECT_ID, ENDPOINT_ID, { status: 'disabled' });

      expect(mockPrisma.webhookEndpoint.update).toHaveBeenCalledWith({
        where: { id: ENDPOINT_ID },
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({
          status: 'disabled',
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          disabledAt: expect.any(Date),
        }),
      });
    });

    it('clears disabledAt when transitioning disabled → active', async () => {
      mockPrisma.webhookEndpoint.findFirst.mockResolvedValue(makeRow({ status: 'disabled' }));
      mockPrisma.webhookEndpoint.update.mockResolvedValue(makeRow({ status: 'active' }));

      await service.update(FOUNDER_ID, PROJECT_ID, ENDPOINT_ID, { status: 'active' });

      expect(mockPrisma.webhookEndpoint.update).toHaveBeenCalledWith({
        where: { id: ENDPOINT_ID },
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({ status: 'active', disabledAt: null }),
      });
    });

    it('does not regenerate the signing secret on update', async () => {
      mockPrisma.webhookEndpoint.findFirst.mockResolvedValue(makeRow());
      mockPrisma.webhookEndpoint.update.mockResolvedValue(makeRow({ url: 'https://new.test' }));

      await service.update(FOUNDER_ID, PROJECT_ID, ENDPOINT_ID, { url: 'https://new.test/hook' });

      expect(mockCrypto.encrypt).not.toHaveBeenCalled();
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      const updateCall = mockPrisma.webhookEndpoint.update.mock.calls[0][0] as {
        data: Record<string, unknown>;
      };
      expect(updateCall.data).not.toHaveProperty('signingSecret');
    });
  });

  describe('delete()', () => {
    it('throws 404 if the endpoint is not in the project', async () => {
      mockPrisma.webhookEndpoint.findFirst.mockResolvedValue(null);
      await expect(service.delete(FOUNDER_ID, PROJECT_ID, ENDPOINT_ID)).rejects.toThrow(
        NotFoundException,
      );
      expect(mockPrisma.webhookEndpoint.delete).not.toHaveBeenCalled();
    });

    it('deletes when the endpoint is owned', async () => {
      mockPrisma.webhookEndpoint.findFirst.mockResolvedValue(makeRow());
      mockPrisma.webhookEndpoint.delete.mockResolvedValue(makeRow());

      await service.delete(FOUNDER_ID, PROJECT_ID, ENDPOINT_ID);

      expect(mockPrisma.webhookEndpoint.delete).toHaveBeenCalledWith({
        where: { id: ENDPOINT_ID },
      });
    });
  });

  describe('listDeliveries()', () => {
    it('returns rows and total, ordered newest first, with the given limit', async () => {
      mockPrisma.webhookEndpoint.findFirst.mockResolvedValue(makeRow());
      mockPrisma.webhookEventDelivery.findMany.mockResolvedValue([makeDeliveryRow()]);
      mockPrisma.webhookEventDelivery.count.mockResolvedValue(1);

      const result = await service.listDeliveries(FOUNDER_ID, PROJECT_ID, ENDPOINT_ID, {
        limit: 25,
      });

      expect(result.rows).toHaveLength(1);
      expect(result.total).toBe(1);
      expect(mockPrisma.webhookEventDelivery.findMany).toHaveBeenCalledWith({
        where: { endpointId: ENDPOINT_ID },
        orderBy: { createdAt: 'desc' },
        take: 25,
      });
    });

    it('honors the `before` cursor', async () => {
      mockPrisma.webhookEndpoint.findFirst.mockResolvedValue(makeRow());
      mockPrisma.webhookEventDelivery.findMany.mockResolvedValue([]);
      mockPrisma.webhookEventDelivery.count.mockResolvedValue(0);

      await service.listDeliveries(FOUNDER_ID, PROJECT_ID, ENDPOINT_ID, {
        limit: 50,
        before: '2026-05-17T11:00:00.000Z',
      });

      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      const findCall = mockPrisma.webhookEventDelivery.findMany.mock.calls[0][0] as {
        where: { endpointId: string; createdAt?: { lt: Date } };
      };
      expect(findCall.where.endpointId).toBe(ENDPOINT_ID);
      expect(findCall.where.createdAt?.lt).toBeInstanceOf(Date);
    });

    it('rejects an invalid `before` cursor', async () => {
      mockPrisma.webhookEndpoint.findFirst.mockResolvedValue(makeRow());
      await expect(
        service.listDeliveries(FOUNDER_ID, PROJECT_ID, ENDPOINT_ID, {
          limit: 50,
          before: 'not-a-date',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('redeliver()', () => {
    it('rejects non-failed deliveries with 409', async () => {
      mockPrisma.webhookEndpoint.findFirst.mockResolvedValue(makeRow());
      mockPrisma.webhookEventDelivery.findFirst.mockResolvedValue(
        makeDeliveryRow({ status: 'delivered' }),
      );

      await expect(
        service.redeliver(FOUNDER_ID, PROJECT_ID, ENDPOINT_ID, 'delivery-1'),
      ).rejects.toThrow(ConflictException);
      expect(mockQueue.add).not.toHaveBeenCalled();
    });

    it('rejects unknown deliveries with 404', async () => {
      mockPrisma.webhookEndpoint.findFirst.mockResolvedValue(makeRow());
      mockPrisma.webhookEventDelivery.findFirst.mockResolvedValue(null);

      await expect(
        service.redeliver(FOUNDER_ID, PROJECT_ID, ENDPOINT_ID, 'unknown'),
      ).rejects.toThrow(NotFoundException);
    });

    it('resets the row to pending and enqueues a fresh job', async () => {
      mockPrisma.webhookEndpoint.findFirst.mockResolvedValue(makeRow());
      mockPrisma.webhookEventDelivery.findFirst.mockResolvedValue(makeDeliveryRow());
      mockPrisma.webhookEventDelivery.update.mockResolvedValue(
        makeDeliveryRow({ status: 'pending', attempts: 0 }),
      );

      const result = await service.redeliver(FOUNDER_ID, PROJECT_ID, ENDPOINT_ID, 'delivery-1');

      expect(result.status).toBe('pending');
      expect(mockPrisma.webhookEventDelivery.update).toHaveBeenCalledWith({
        where: { id: 'delivery-1' },
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({
          status: 'pending',
          attempts: 0,
          nextRetryAt: null,
          responseStatus: null,
          responseBody: null,
        }),
      });
      expect(mockQueue.add).toHaveBeenCalledWith(
        'deliver',
        { deliveryId: 'delivery-1', attempt: 0 },
        expect.objectContaining({ jobId: expect.stringMatching(/^manual:delivery-1:/) as string }),
      );
    });
  });
});
