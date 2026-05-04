import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { McpLoopbackController } from './mcp-loopback.controller.js';
import { McpLoopbackService } from './mcp-loopback.service.js';
import { McpKeyAuthGuard } from './mcp-key-auth.guard.js';
import { McpRateLimitGuard } from './mcp-rate-limit.guard.js';
import type { ApiKey, Project } from '@prisma/client';
import type { Request } from 'express';

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const FOUNDER_ID = '00000000-0000-4000-8000-000000000002';
const API_KEY_ID = '00000000-0000-4000-8000-000000000003';

function makeRequest(overrides: Partial<Record<string, unknown>> = {}): Request & {
  apiKey: ApiKey;
  project: Project;
  scopes: string[];
  ipAddress: string;
} {
  return {
    apiKey: { id: API_KEY_ID } as ApiKey,
    project: { id: PROJECT_ID, founderId: FOUNDER_ID } as Project,
    scopes: ['drafts:read', 'users:read', 'metrics:read', 'kb:read'],
    ipAddress: '127.0.0.1',
    ...overrides,
  } as never;
}

describe('McpLoopbackController', () => {
  let controller: McpLoopbackController;
  let service: jest.Mocked<McpLoopbackService>;

  beforeEach(async () => {
    service = {
      invokeTool: jest.fn(),
      readResource: jest.fn(),
    } as unknown as jest.Mocked<McpLoopbackService>;

    const module: TestingModule = await Test.createTestingModule({
      controllers: [McpLoopbackController],
      providers: [{ provide: McpLoopbackService, useValue: service }],
    })
      .overrideGuard(McpKeyAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(McpRateLimitGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<McpLoopbackController>(McpLoopbackController);
  });

  describe('invokeTool', () => {
    it('calls service.invokeTool and wraps result in { data }', async () => {
      const toolResult = { result: { rowCount: 0, users: [] }, rowCount: 0 };
      service.invokeTool.mockResolvedValue(toolResult);

      const req = makeRequest();
      const body = { args: { limit: 10 } };
      const response = await controller.invokeTool(req, 'af_list_users', body);

      expect(response).toEqual({ data: toolResult });
      expect(service.invokeTool).toHaveBeenCalledWith(
        'af_list_users',
        { limit: 10 },
        expect.objectContaining({
          projectId: PROJECT_ID,
          founderId: FOUNDER_ID,
          apiKeyId: API_KEY_ID,
          scopes: req.scopes,
          ipAddress: '127.0.0.1',
          idempotencyKey: undefined,
        }),
      );
    });

    it('passes idempotencyKey from body to service', async () => {
      service.invokeTool.mockResolvedValue({ result: {} });
      const req = makeRequest();
      const body = { args: {}, idempotencyKey: 'idem-xyz' };
      await controller.invokeTool(req, 'af_get_metrics', body);

      expect(service.invokeTool).toHaveBeenCalledWith(
        'af_get_metrics',
        {},
        expect.objectContaining({ idempotencyKey: 'idem-xyz' }),
      );
    });

    it('propagates NotFoundException from service', async () => {
      service.invokeTool.mockRejectedValue(
        new NotFoundException({ errors: [{ code: 'unknown_tool', message: 'Unknown' }] }),
      );
      const req = makeRequest();
      await expect(controller.invokeTool(req, 'af_nonexistent', { args: {} })).rejects.toThrow(
        NotFoundException,
      );
    });

    it('defaults args to {} when body.args is undefined', async () => {
      service.invokeTool.mockResolvedValue({ result: {} });
      const req = makeRequest();
      await controller.invokeTool(req, 'af_list_users', { args: undefined });

      expect(service.invokeTool).toHaveBeenCalledWith('af_list_users', {}, expect.any(Object));
    });
  });

  describe('readResource', () => {
    it('calls service.readResource and wraps result in { data }', async () => {
      const contents = { uri: 'af://projects', mimeType: 'application/json', text: '{}' };
      service.readResource.mockResolvedValue(contents);

      const req = makeRequest();
      const body = { uri: 'af://projects' };
      const response = await controller.readResource(req, body);

      expect(response).toEqual({ data: contents });
      expect(service.readResource).toHaveBeenCalledWith(
        'af://projects',
        expect.objectContaining({
          projectId: PROJECT_ID,
          founderId: FOUNDER_ID,
          apiKeyId: API_KEY_ID,
        }),
      );
    });

    it('propagates NotFoundException from service on unknown resource', async () => {
      service.readResource.mockRejectedValue(
        new NotFoundException({ errors: [{ code: 'unknown_resource', message: 'Unknown' }] }),
      );
      const req = makeRequest();
      await expect(controller.readResource(req, { uri: 'af://unknown/path' })).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
