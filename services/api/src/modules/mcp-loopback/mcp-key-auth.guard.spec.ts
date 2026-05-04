import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { ApiKeyStatus, ApiKeyType } from '@prisma/client';
import { McpKeyAuthGuard } from './mcp-key-auth.guard.js';
import { ApiKeyService } from '../api-keys/api-key.service.js';

const FAKE_PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const FAKE_API_KEY_ID = '00000000-0000-4000-8000-000000000002';
const VALID_MCP_KEY = 'AF_MCP_' + 'A'.repeat(32);

function makeProject(overrides: Record<string, unknown> = {}) {
  return {
    id: FAKE_PROJECT_ID,
    founderId: '00000000-0000-4000-8000-000000000003',
    name: 'Test Project',
    timezone: 'UTC',
    status: 'active',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeMcpApiKey(overrides: Record<string, unknown> = {}) {
  return {
    id: FAKE_API_KEY_ID,
    projectId: FAKE_PROJECT_ID,
    name: 'Test MCP Key',
    keyHash: 'fakehash',
    last4: '1234',
    status: ApiKeyStatus.active,
    keyType: ApiKeyType.mcp,
    scopes: ['drafts:read', 'users:read'],
    lastUsedAt: null,
    createdAt: new Date(),
    revokedAt: null,
    ...overrides,
  };
}

function makeExecutionContext(
  authHeader?: string,
  extraHeaders: Record<string, string> = {},
): { ctx: ExecutionContext; request: Record<string, unknown> } {
  const request: Record<string, unknown> = {
    headers: {
      authorization: authHeader,
      ...extraHeaders,
    },
    socket: { remoteAddress: '127.0.0.1' },
  };

  const ctx = {
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;

  return { ctx, request };
}

describe('McpKeyAuthGuard', () => {
  let guard: McpKeyAuthGuard;
  let apiKeyService: jest.Mocked<ApiKeyService>;

  beforeEach(() => {
    apiKeyService = {
      resolveByPlaintext: jest.fn(),
      resolveByPlaintextForType: jest.fn(),
      issue: jest.fn(),
      listForProject: jest.fn(),
      listByType: jest.fn(),
      revoke: jest.fn(),
    } as unknown as jest.Mocked<ApiKeyService>;

    guard = new McpKeyAuthGuard(apiKeyService);
  });

  it('throws UnauthorizedException with missing_bearer when Authorization header is absent', async () => {
    const { ctx } = makeExecutionContext(undefined);

    const missingBearerMatch: unknown = expect.arrayContaining([
      expect.objectContaining({ code: 'missing_bearer' }),
    ]);
    await expect(guard.canActivate(ctx)).rejects.toMatchObject({
      response: { errors: missingBearerMatch },
    });
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('throws UnauthorizedException with missing_bearer when Authorization is not Bearer', async () => {
    const { ctx } = makeExecutionContext('Basic base64value');

    const missingBearerMatch: unknown = expect.arrayContaining([
      expect.objectContaining({ code: 'missing_bearer' }),
    ]);
    await expect(guard.canActivate(ctx)).rejects.toMatchObject({
      response: { errors: missingBearerMatch },
    });
  });

  it('throws UnauthorizedException with wrong_prefix when key does not start with AF_MCP_', async () => {
    const { ctx } = makeExecutionContext('Bearer sk_wrongprefix');

    const wrongPrefixMatch: unknown = expect.arrayContaining([
      expect.objectContaining({ code: 'wrong_prefix' }),
    ]);
    await expect(guard.canActivate(ctx)).rejects.toMatchObject({
      response: { errors: wrongPrefixMatch },
    });
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('throws UnauthorizedException with invalid_or_revoked when key is not found', async () => {
    apiKeyService.resolveByPlaintextForType.mockResolvedValue(null);
    const { ctx } = makeExecutionContext(`Bearer ${VALID_MCP_KEY}`);

    const invalidMatch: unknown = expect.arrayContaining([
      expect.objectContaining({ code: 'invalid_or_revoked' }),
    ]);
    await expect(guard.canActivate(ctx)).rejects.toMatchObject({
      response: { errors: invalidMatch },
    });
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('throws ForbiddenException with project_inactive when project is paused', async () => {
    const key = makeMcpApiKey();
    const project = makeProject({ status: 'paused_manual' });
    apiKeyService.resolveByPlaintextForType.mockResolvedValue({ apiKey: key, project } as never);
    const { ctx } = makeExecutionContext(`Bearer ${VALID_MCP_KEY}`);

    const inactiveMatch: unknown = expect.arrayContaining([
      expect.objectContaining({ code: 'project_inactive' }),
    ]);
    await expect(guard.canActivate(ctx)).rejects.toMatchObject({
      response: { errors: inactiveMatch },
    });
    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });

  it('returns true and populates req.apiKey, req.project, req.scopes on valid key', async () => {
    const key = makeMcpApiKey();
    const project = makeProject();
    apiKeyService.resolveByPlaintextForType.mockResolvedValue({ apiKey: key, project } as never);

    const { ctx, request } = makeExecutionContext(`Bearer ${VALID_MCP_KEY}`);
    const result = await guard.canActivate(ctx);

    expect(result).toBe(true);
    expect(request['apiKey']).toBe(key);
    expect(request['project']).toBe(project);
    expect(request['scopes']).toEqual(['drafts:read', 'users:read']);
  });

  it('extracts IP address from x-forwarded-for header', async () => {
    const key = makeMcpApiKey();
    const project = makeProject();
    apiKeyService.resolveByPlaintextForType.mockResolvedValue({ apiKey: key, project } as never);

    const { ctx, request } = makeExecutionContext(`Bearer ${VALID_MCP_KEY}`, {
      'x-forwarded-for': '203.0.113.5, 10.0.0.1',
    });
    await guard.canActivate(ctx);

    expect(request['ipAddress']).toBe('203.0.113.5');
  });

  it('falls back to socket remoteAddress when x-forwarded-for is absent', async () => {
    const key = makeMcpApiKey();
    const project = makeProject();
    apiKeyService.resolveByPlaintextForType.mockResolvedValue({ apiKey: key, project } as never);

    const { ctx, request } = makeExecutionContext(`Bearer ${VALID_MCP_KEY}`);
    await guard.canActivate(ctx);

    expect(request['ipAddress']).toBe('127.0.0.1');
  });

  it('calls resolveByPlaintextForType with ApiKeyType.mcp', async () => {
    apiKeyService.resolveByPlaintextForType.mockResolvedValue(null);
    const { ctx } = makeExecutionContext(`Bearer ${VALID_MCP_KEY}`);
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
    expect(apiKeyService.resolveByPlaintextForType).toHaveBeenCalledWith(
      VALID_MCP_KEY,
      ApiKeyType.mcp,
    );
  });
});
