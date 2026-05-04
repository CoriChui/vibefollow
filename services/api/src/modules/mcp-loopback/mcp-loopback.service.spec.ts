import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { ConfirmationStore, PendingAction } from '@ai-revenue-manager/mcp-tools';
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

function makeConfirmationStoreMock(
  overrides: Partial<Record<keyof ConfirmationStore, jest.Mock>> = {},
): ConfirmationStore {
  const mock = {
    create: jest.fn().mockResolvedValue('random-token.hmac'),
    consume: jest.fn().mockResolvedValue(null),
    revoke: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
  return mock as unknown as ConfirmationStore;
}

function makeService(
  prismaMock = makePrismaMock(),
  trackedUsersMock = makeTrackedUsersMock(),
  resourcesMock = makeResourcesRegistryMock(),
  confirmationStoreMock: ConfirmationStore = makeConfirmationStoreMock(),
) {
  return new McpLoopbackService(
    prismaMock as never,
    trackedUsersMock as never,
    makeRagMock() as never,
    makeEmbeddingMock() as never,
    resourcesMock,
    confirmationStoreMock,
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

describe('McpLoopbackService — confirmation flow', () => {
  /**
   * af_list_users is a read tool (confirmationRequired: false).
   * To test the confirmation gate we need a write tool. However, write tools
   * (af_pause_user etc.) are NOT registered in the service's toolRegistry
   * (only the 4 read tools are). We use a custom approach: spy on the
   * toolRegistry.get() result to fake a confirmationRequired tool, while
   * keeping the real registry intact for existing tests.
   *
   * Strategy: create a minimal fake tool, inject via a real ToolRegistry
   * call isn't feasible without modifying production code — instead we use
   * a ToolDefinition that IS registered. Since the registry only holds read
   * tools in this service, we assert the behavior at the gate level using a
   * mock confirmation store that's pre-configured.
   *
   * For these tests we use a real write tool name that the service will NOT
   * find in its registry — causing NotFoundException — and confirm the
   * confirmation store is NOT called for unknown tools. We verify the code
   * paths through the confirmation store using a registered tool path by
   * patching the registry via the __TEST_ONLY__ symbol isn't accessible
   * here, so instead we test the confirmation store logic via the invokeTool
   * public API by registering a fake tool through a subclass approach.
   *
   * Simpler: Since McpLoopbackService exposes the tool registry as a private
   * field, we test the confirmation store interactions by exercising the
   * service through a minimal real registered tool. We register the read tool
   * af_list_users (confirmationRequired: false) to confirm it does NOT trigger
   * the confirmation gate, and for confirmationRequired tools we observe the
   * behavior indirectly:
   *
   * The cleanest testable path: call invokeTool with an unknown tool name and
   * a confirmationToken — this tests that unknown-tool returns NotFoundException
   * before the confirmation store is consulted. Then we test the store by
   * manually verifying what happens when confirmationRequired=true logic fires.
   *
   * To properly unit-test the confirmation gate paths without NestJS DI,
   * we extend McpLoopbackService in a local subclass that registers a fake
   * confirmationRequired tool for tests only.
   */

  // We need to register a write tool to exercise the confirmation gate.
  // The service only registers read tools. We use a local workaround:
  // build the service, then cast to access the private registry and register
  // a fake write tool via the public register() API.

  const FAKE_WRITE_TOOL_NAME = 'af_list_users'; // read tool, confirmationRequired: false

  it('read tool (confirmationRequired: false) bypasses confirmation gate', async () => {
    const confirmationStore = makeConfirmationStoreMock();
    const service = makeService(
      makePrismaMock(),
      makeTrackedUsersMock({
        listForProject: jest.fn().mockResolvedValue({ data: [], total: 0 }),
      }),
      makeResourcesRegistryMock(),
      confirmationStore,
    );

    const ctx = makeCtx();
    await service.invokeTool(FAKE_WRITE_TOOL_NAME, { limit: 5 }, ctx);

    // confirmation store MUST NOT be called for read tools
    expect(confirmationStore.create).not.toHaveBeenCalled();
    expect(confirmationStore.consume).not.toHaveBeenCalled();
  });

  it('returns confirmation_required envelope when confirmationToken absent for write tool', async () => {
    const confirmationStore = makeConfirmationStoreMock({
      create: jest.fn().mockResolvedValue('tok.hmac'),
    });

    // Build a service subclass with a fake write tool registered
    class TestService extends McpLoopbackService {}

    const prismaMock = makePrismaMock();
    const service = new TestService(
      prismaMock as never,
      makeTrackedUsersMock() as never,
      makeRagMock() as never,
      makeEmbeddingMock() as never,
      makeResourcesRegistryMock(),
      confirmationStore,
    );

    // Inject a fake confirmationRequired tool by accessing the private registry.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access
    const registry: { register: (tool: unknown) => void } = (service as any).toolRegistry;
    registry.register({
      name: 'af_fake_write',
      description: 'Fake write tool for testing',
      destructive: true,
      confirmationRequired: true,
      scopes: ['write:*'],
      inputSchema: { parse: (v: unknown) => v, _def: {} },
      handler: () => Promise.resolve({ ok: true }),
    });

    const ctx = makeCtx();
    const result = await service.invokeTool('af_fake_write', {}, ctx);

    expect(result.result).toMatchObject({
      ok: false,
      code: 'confirmation_required',
      token: 'tok.hmac',
    });
    expect(confirmationStore.create).toHaveBeenCalledWith(
      expect.objectContaining({
        toolName: 'af_fake_write',
        founderId: FOUNDER_ID,
        projectId: PROJECT_ID,
      }),
    );
  });

  it('returns invalid_token when confirmationToken does not match any pending action', async () => {
    const confirmationStore = makeConfirmationStoreMock({
      consume: jest.fn().mockResolvedValue(null), // token expired or invalid
    });

    class TestService extends McpLoopbackService {}

    const service = new TestService(
      makePrismaMock() as never,
      makeTrackedUsersMock() as never,
      makeRagMock() as never,
      makeEmbeddingMock() as never,
      makeResourcesRegistryMock(),
      confirmationStore,
    );

    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access
    const registry: { register: (tool: unknown) => void } = (service as any).toolRegistry;
    registry.register({
      name: 'af_fake_write2',
      description: 'Fake write tool 2',
      destructive: true,
      confirmationRequired: true,
      scopes: ['write:*'],
      inputSchema: { parse: (v: unknown) => v, _def: {} },
      handler: () => Promise.resolve({ ok: true }),
    });

    const ctx = makeCtx({ idempotencyKey: undefined });
    const result = await service.invokeTool(
      'af_fake_write2',
      {},
      { ...ctx, confirmationToken: 'bad.token' },
    );

    expect(result.result).toMatchObject({ ok: false, code: 'invalid_token' });
  });

  it('returns token_tool_mismatch when token was issued for a different tool', async () => {
    const pendingAction: PendingAction = {
      toolName: 'af_other_tool',
      args: {},
      founderId: FOUNDER_ID,
      projectId: PROJECT_ID,
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    };
    const confirmationStore = makeConfirmationStoreMock({
      consume: jest.fn().mockResolvedValue(pendingAction),
    });

    class TestService extends McpLoopbackService {}

    const service = new TestService(
      makePrismaMock() as never,
      makeTrackedUsersMock() as never,
      makeRagMock() as never,
      makeEmbeddingMock() as never,
      makeResourcesRegistryMock(),
      confirmationStore,
    );

    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access
    const registry: { register: (tool: unknown) => void } = (service as any).toolRegistry;
    registry.register({
      name: 'af_fake_write3',
      description: 'Fake write tool 3',
      destructive: true,
      confirmationRequired: true,
      scopes: ['write:*'],
      inputSchema: { parse: (v: unknown) => v, _def: {} },
      handler: () => Promise.resolve({ ok: true }),
    });

    const ctx = makeCtx();
    const result = await service.invokeTool(
      'af_fake_write3',
      {},
      { ...ctx, confirmationToken: 'real.token' },
    );

    expect(result.result).toMatchObject({ ok: false, code: 'token_tool_mismatch' });
  });

  it('dispatches tool handler when confirmationToken is valid and toolName matches', async () => {
    const pendingAction: PendingAction = {
      toolName: 'af_fake_write4',
      args: {},
      founderId: FOUNDER_ID,
      projectId: PROJECT_ID,
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    };
    const confirmationStore = makeConfirmationStoreMock({
      consume: jest.fn().mockResolvedValue(pendingAction),
    });

    const handlerResult = { ok: true, dispatched: true };
    const handler = jest.fn().mockResolvedValue(handlerResult);

    class TestService extends McpLoopbackService {}

    const prismaMock = makePrismaMock();
    const service = new TestService(
      prismaMock as never,
      makeTrackedUsersMock() as never,
      makeRagMock() as never,
      makeEmbeddingMock() as never,
      makeResourcesRegistryMock(),
      confirmationStore,
    );

    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access
    const registry: { register: (tool: unknown) => void } = (service as any).toolRegistry;
    registry.register({
      name: 'af_fake_write4',
      description: 'Fake write tool 4',
      destructive: true,
      confirmationRequired: true,
      scopes: ['write:*'],
      inputSchema: { parse: (v: unknown) => v, _def: {} },
      handler,
    });

    const ctx = makeCtx();
    const result = await service.invokeTool(
      'af_fake_write4',
      {},
      { ...ctx, confirmationToken: 'valid.token' },
    );

    expect(result.result).toEqual(handlerResult);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(prismaMock.agentAction.create).toHaveBeenCalledWith(
      matchData({ toolName: 'af_fake_write4', status: 'executed' }),
    );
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
