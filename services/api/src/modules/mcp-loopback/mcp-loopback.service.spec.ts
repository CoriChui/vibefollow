import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { McpLoopbackService } from './mcp-loopback.service.js';
import { McpResourcesRegistry, ForbiddenUriScopeError } from './mcp-resources.registry.js';

/** Helper: create a typed `unknown` matcher for nested expect.objectContaining assertions. */
function matchData(fields: Record<string, unknown>): unknown {
  const inner: unknown = expect.objectContaining(fields);
  return expect.objectContaining({ data: inner });
}

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const FOUNDER_ID = '00000000-0000-4000-8000-000000000002';
const API_KEY_ID = '00000000-0000-4000-8000-000000000003';

function makeCtx(
  overrides: Partial<{
    projectId: string;
    founderId: string;
    apiKeyId: string;
    scopes: string[];
    ipAddress: string;
    idempotencyKey?: string;
  }> = {},
) {
  return {
    projectId: PROJECT_ID,
    founderId: FOUNDER_ID,
    apiKeyId: API_KEY_ID,
    scopes: ['drafts:read', 'users:read', 'metrics:read', 'kb:read'],
    ipAddress: '127.0.0.1',
    ...overrides,
  };
}

// All mock factories return plain objects with jest.fn() — cast with `as never` at injection sites.

function makePrismaMock(overrides: Record<string, Record<string, jest.Mock>> = {}) {
  return {
    trackedUser: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      findFirst: jest.fn().mockResolvedValue(null),
      groupBy: jest.fn().mockResolvedValue([]),
      ...overrides['trackedUser'],
    },
    emailSendLog: {
      groupBy: jest.fn().mockResolvedValue([]),
      ...overrides['emailSendLog'],
    },
    draft: {
      count: jest.fn().mockResolvedValue(0),
      ...overrides['draft'],
    },
    reply: {
      count: jest.fn().mockResolvedValue(0),
      ...overrides['reply'],
    },
    event: {
      findMany: jest.fn().mockResolvedValue([]),
      ...overrides['event'],
    },
    agentAction: {
      create: jest.fn().mockResolvedValue({}),
      ...overrides['agentAction'],
    },
  };
}

function makeTrackedUsersMock(overrides: Record<string, jest.Mock> = {}) {
  return {
    listForProject: jest.fn().mockResolvedValue({ data: [], total: 0 }),
    ...overrides,
  };
}

function makeRagMock() {
  return { queryTopK: jest.fn().mockResolvedValue([]) };
}

function makeEmbeddingMock() {
  return { embedOne: jest.fn().mockResolvedValue(new Array(1536).fill(0)) };
}

function makeResourcesRegistryMock(match: jest.Mock = jest.fn().mockReturnValue(null)) {
  return { registry: { match } } as unknown as McpResourcesRegistry;
}

function makeService(
  prismaMock = makePrismaMock(),
  trackedUsersMock = makeTrackedUsersMock(),
  resourcesMock = makeResourcesRegistryMock(),
) {
  return new McpLoopbackService(
    prismaMock as never,
    trackedUsersMock as never,
    makeRagMock() as never,
    makeEmbeddingMock() as never,
    resourcesMock,
  );
}

// ---------------------------------------------------------------------------

describe('McpLoopbackService — tool dispatch', () => {
  it('dispatches af_list_users and returns result with rowCount', async () => {
    const user = {
      id: '00000000-0000-4000-8000-000000000099',
      externalUserId: 'ext-1',
      email: 'alice@example.com',
      lifecycleStage: 'activated',
      engagementScore: 50,
      lastEventAt: null,
      createdAt: new Date(),
    };
    const trackedUsersMock = makeTrackedUsersMock({
      listForProject: jest.fn().mockResolvedValue({ data: [user], total: 1 }),
    });
    const prismaMock = makePrismaMock();
    const service = makeService(prismaMock, trackedUsersMock);

    const ctx = makeCtx();
    const result = await service.invokeTool('af_list_users', { limit: 10 }, ctx);

    expect(result.result).toBeDefined();
    expect(result.rowCount).toBe(1);
    expect(prismaMock.agentAction.create).toHaveBeenCalledWith(
      matchData({
        toolName: 'af_list_users',
        surface: 'mcp_stdio',
        status: 'executed',
        projectId: PROJECT_ID,
        founderId: FOUNDER_ID,
        apiKeyId: API_KEY_ID,
      }),
    );
  });

  it('dispatches af_get_metrics and writes agent_actions row', async () => {
    const prismaMock = makePrismaMock();
    const service = makeService(prismaMock);

    const ctx = makeCtx();
    const result = await service.invokeTool(
      'af_get_metrics',
      { from: '2026-01-01', to: '2026-01-07' },
      ctx,
    );
    expect(result.result).toBeDefined();
    expect(prismaMock.agentAction.create).toHaveBeenCalledWith(
      matchData({ toolName: 'af_get_metrics', status: 'executed' }),
    );
  });

  it('dispatches af_search_kb and writes agent_actions row', async () => {
    const prismaMock = makePrismaMock();
    const service = makeService(prismaMock);

    const ctx = makeCtx();
    const result = await service.invokeTool('af_search_kb', { query: 'pricing', topK: 3 }, ctx);
    expect(result.result).toBeDefined();
    expect(prismaMock.agentAction.create).toHaveBeenCalledTimes(1);
  });

  it('dispatches af_get_user_profile and writes agent_actions row', async () => {
    const prismaMock = makePrismaMock();
    const service = makeService(prismaMock);

    const ctx = makeCtx();
    // No userId or externalId → handler returns ok: false, code: missing_identifier
    const result = await service.invokeTool('af_get_user_profile', {}, ctx);
    expect((result.result as { ok: boolean }).ok).toBe(false);
    expect(prismaMock.agentAction.create).toHaveBeenCalledWith(
      matchData({ toolName: 'af_get_user_profile', status: 'executed' }),
    );
  });

  it('throws NotFoundException and writes failed agent_action for unknown tool', async () => {
    const prismaMock = makePrismaMock();
    const service = makeService(prismaMock);

    const ctx = makeCtx();
    await expect(service.invokeTool('af_nonexistent', {}, ctx)).rejects.toThrow(NotFoundException);
    expect(prismaMock.agentAction.create).toHaveBeenCalledWith(
      matchData({ toolName: 'af_nonexistent', status: 'failed' }),
    );
  });

  it('writes failed agent_action on tool execution error', async () => {
    const trackedUsersMock = makeTrackedUsersMock({
      listForProject: jest.fn().mockRejectedValue(new Error('DB down')),
    });
    const prismaMock = makePrismaMock();
    const service = makeService(prismaMock, trackedUsersMock);

    const ctx = makeCtx();
    await expect(service.invokeTool('af_list_users', { limit: 5 }, ctx)).rejects.toThrow('DB down');
    expect(prismaMock.agentAction.create).toHaveBeenCalledWith(
      matchData({ status: 'failed', errorMessage: 'DB down' }),
    );
  });
});

describe('McpLoopbackService — PII masking per scope', () => {
  it('masks user email in af_list_users result when users:read:pii scope absent', async () => {
    const user = {
      id: '00000000-0000-4000-8000-000000000099',
      externalUserId: 'ext-1',
      email: 'bob@example.com',
      lifecycleStage: 'activated',
      engagementScore: 10,
      lastEventAt: null,
      createdAt: new Date(),
    };
    const trackedUsersMock = makeTrackedUsersMock({
      listForProject: jest.fn().mockResolvedValue({ data: [user], total: 1 }),
    });
    const service = makeService(makePrismaMock(), trackedUsersMock);
    const ctx = makeCtx({ scopes: ['users:read'] });
    const result = await service.invokeTool('af_list_users', { limit: 10 }, ctx);
    const body = result.result as { users: Array<{ email: string }> };
    expect(body.users[0]?.email).toBe('b***@example.com');
  });

  it('does not mask user email when users:read:pii scope is present', async () => {
    const user = {
      id: '00000000-0000-4000-8000-000000000099',
      externalUserId: 'ext-1',
      email: 'bob@example.com',
      lifecycleStage: 'activated',
      engagementScore: 10,
      lastEventAt: null,
      createdAt: new Date(),
    };
    const trackedUsersMock = makeTrackedUsersMock({
      listForProject: jest.fn().mockResolvedValue({ data: [user], total: 1 }),
    });
    const service = makeService(makePrismaMock(), trackedUsersMock);
    const ctx = makeCtx({ scopes: ['users:read:pii'] });
    const result = await service.invokeTool('af_list_users', { limit: 10 }, ctx);
    const body = result.result as { users: Array<{ email: string }> };
    expect(body.users[0]?.email).toBe('bob@example.com');
  });

  it('masks user profile email when users:read:pii absent', async () => {
    const prismaMock = makePrismaMock({
      trackedUser: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        findFirst: jest.fn().mockResolvedValue({
          id: '00000000-0000-4000-8000-000000000099',
          email: 'carol@example.com',
          projectId: PROJECT_ID,
          externalUserId: 'ext-2',
          lifecycleStage: 'activated',
          engagementScore: 0,
          traits: {},
          lastEventAt: null,
          planName: null,
          planInterval: null,
          planMrr: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
        groupBy: jest.fn().mockResolvedValue([]),
      },
    });

    const service = makeService(prismaMock);
    const ctx = makeCtx({ scopes: ['users:read'] });
    const result = await service.invokeTool(
      'af_get_user_profile',
      { userId: '00000000-0000-4000-8000-000000000099' },
      ctx,
    );
    const body = result.result as { ok: boolean; user: { email: string } };
    expect(body.ok).toBe(true);
    expect(body.user.email).toBe('c***@example.com');
  });
});

describe('McpLoopbackService — agent_actions idempotencyKey', () => {
  it('passes idempotencyKey through to agent_action row', async () => {
    const prismaMock = makePrismaMock();
    const service = makeService(prismaMock);

    const ctx = makeCtx({ idempotencyKey: 'idem-key-123' });
    await service.invokeTool('af_list_users', { limit: 5 }, ctx);

    expect(prismaMock.agentAction.create).toHaveBeenCalledWith(
      matchData({ idempotencyKey: 'idem-key-123' }),
    );
  });
});

describe('McpLoopbackService — resource reads', () => {
  it('throws NotFoundException for unknown resource URI', async () => {
    const prismaMock = makePrismaMock();
    const service = makeService(prismaMock);

    const ctx = makeCtx();
    await expect(service.readResource('af://unknown/path', ctx)).rejects.toThrow(NotFoundException);
    expect(prismaMock.agentAction.create).toHaveBeenCalledWith(
      matchData({ toolName: 'resource:af://unknown/path', status: 'failed' }),
    );
  });

  it('throws ForbiddenException when resource handler throws ForbiddenUriScopeError', async () => {
    const scopeError = new ForbiddenUriScopeError('af://project/other-id');
    const resourcesRegistry = makeResourcesRegistryMock(
      jest.fn().mockReturnValue({
        template: { handler: jest.fn().mockRejectedValue(scopeError) },
        params: { id: 'other-id' },
      }),
    );

    const prismaMock = makePrismaMock();
    const service = makeService(prismaMock, makeTrackedUsersMock(), resourcesRegistry);

    const ctx = makeCtx();
    await expect(service.readResource('af://project/other-id', ctx)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('writes executed agent_action row on successful resource read', async () => {
    const resourceContents = { uri: 'af://projects', mimeType: 'application/json', text: '{}' };
    const resourcesRegistry = makeResourcesRegistryMock(
      jest.fn().mockReturnValue({
        template: { handler: jest.fn().mockResolvedValue(resourceContents) },
        params: {},
      }),
    );

    const prismaMock = makePrismaMock();
    const service = makeService(prismaMock, makeTrackedUsersMock(), resourcesRegistry);

    const ctx = makeCtx();
    const result = await service.readResource('af://projects', ctx);

    expect(result).toBe(resourceContents);
    expect(prismaMock.agentAction.create).toHaveBeenCalledWith(
      matchData({ toolName: 'resource:af://projects', status: 'executed', surface: 'mcp_stdio' }),
    );
  });
});
