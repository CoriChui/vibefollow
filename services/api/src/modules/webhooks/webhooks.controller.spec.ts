/**
 * Unit tests for WebhooksController. The service is mocked; we only check
 * that the controller wires (founder, projectId, endpointId, dto) through to
 * the service correctly and returns the documented envelope shape.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { WebhooksController } from './webhooks.controller.js';
import { WebhookEndpointService } from './webhook-endpoint.service.js';

const FOUNDER = {
  id: 'founder-1',
  email: 'a@b.c',
  status: 'active',
} as unknown as Parameters<WebhooksController['list']>[0];
const PROJECT_ID = '00000000-0000-0000-0000-000000000001';
const ENDPOINT_ID = '00000000-0000-0000-0000-000000000002';
const DELIVERY_ID = '00000000-0000-0000-0000-000000000003';

const mockService = {
  list: jest.fn(),
  create: jest.fn(),
  update: jest.fn(),
  delete: jest.fn(),
  listDeliveries: jest.fn(),
  redeliver: jest.fn(),
};

describe('WebhooksController', () => {
  let ctrl: WebhooksController;

  beforeEach(async () => {
    jest.clearAllMocks();
    const mod: TestingModule = await Test.createTestingModule({
      controllers: [WebhooksController],
      providers: [{ provide: WebhookEndpointService, useValue: mockService }],
    }).compile();
    ctrl = mod.get(WebhooksController);
  });

  it('list() forwards founder.id + projectId and wraps in { data }', async () => {
    mockService.list.mockResolvedValue([{ id: ENDPOINT_ID }]);
    const result = await ctrl.list(FOUNDER, PROJECT_ID);
    expect(mockService.list).toHaveBeenCalledWith(FOUNDER.id, PROJECT_ID);
    expect(result).toEqual({ data: [{ id: ENDPOINT_ID }] });
  });

  it('create() forwards founder.id + dto and returns the one-time secret in the envelope', async () => {
    mockService.create.mockResolvedValue({
      id: ENDPOINT_ID,
      url: 'https://x.test/hook',
      events: [],
      status: 'active',
      signingSecret: 'whsec_plaintext',
    });
    const result = await ctrl.create(FOUNDER, PROJECT_ID, {
      url: 'https://x.test/hook',
      events: ['email.opened'],
    });
    expect(mockService.create).toHaveBeenCalledWith(FOUNDER.id, PROJECT_ID, {
      url: 'https://x.test/hook',
      events: ['email.opened'],
    });
    expect(result.data.signingSecret).toBe('whsec_plaintext');
  });

  it('update() forwards all three patchable fields', async () => {
    mockService.update.mockResolvedValue({ id: ENDPOINT_ID });
    await ctrl.update(FOUNDER, PROJECT_ID, ENDPOINT_ID, {
      url: 'https://y.test/hook',
      events: ['email.bounced'],
      status: 'disabled',
    });
    expect(mockService.update).toHaveBeenCalledWith(FOUNDER.id, PROJECT_ID, ENDPOINT_ID, {
      url: 'https://y.test/hook',
      events: ['email.bounced'],
      status: 'disabled',
    });
  });

  it('delete() returns void (204 status set via @HttpCode)', async () => {
    mockService.delete.mockResolvedValue(undefined);
    const result = await ctrl.delete(FOUNDER, PROJECT_ID, ENDPOINT_ID);
    expect(result).toBeUndefined();
    expect(mockService.delete).toHaveBeenCalledWith(FOUNDER.id, PROJECT_ID, ENDPOINT_ID);
  });

  it('listDeliveries() returns rows under { data } with pagination meta', async () => {
    mockService.listDeliveries.mockResolvedValue({
      rows: [{ id: DELIVERY_ID }],
      total: 1,
    });
    const result = await ctrl.listDeliveries(FOUNDER, PROJECT_ID, ENDPOINT_ID, {
      limit: 25,
    });
    expect(mockService.listDeliveries).toHaveBeenCalledWith(FOUNDER.id, PROJECT_ID, ENDPOINT_ID, {
      limit: 25,
      before: undefined,
    });
    expect(result).toEqual({
      data: [{ id: DELIVERY_ID }],
      meta: { pagination: { total: 1, limit: 25 } },
    });
  });

  it('redeliver() forwards all ids and wraps the result', async () => {
    mockService.redeliver.mockResolvedValue({ status: 'pending' });
    const result = await ctrl.redeliver(FOUNDER, PROJECT_ID, ENDPOINT_ID, DELIVERY_ID);
    expect(mockService.redeliver).toHaveBeenCalledWith(
      FOUNDER.id,
      PROJECT_ID,
      ENDPOINT_ID,
      DELIVERY_ID,
    );
    expect(result).toEqual({ data: { status: 'pending' } });
  });
});
