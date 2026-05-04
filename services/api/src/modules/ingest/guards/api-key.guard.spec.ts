import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { ApiKeyStatus, ApiKeyType } from '@prisma/client';
import { ApiKeyGuard } from './api-key.guard.js';
import { ApiKeyService } from '../../api-keys/api-key.service.js';

const FAKE_PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const FAKE_API_KEY_ID = '00000000-0000-4000-8000-000000000002';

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

function makeApiKey(overrides: Record<string, unknown> = {}) {
  return {
    id: FAKE_API_KEY_ID,
    projectId: FAKE_PROJECT_ID,
    name: 'Test Key',
    keyHash: 'fakehash',
    last4: '1234',
    status: ApiKeyStatus.active,
    keyType: ApiKeyType.ingest,
    scopes: ['ingest:write'],
    lastUsedAt: null,
    createdAt: new Date(),
    revokedAt: null,
    ...overrides,
  };
}

function makeExecutionContext(authHeader?: string): ExecutionContext {
  const request = {
    headers: {
      authorization: authHeader,
    },
  };

  return {
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
}

describe('ApiKeyGuard (ingest)', () => {
  let guard: ApiKeyGuard;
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

    guard = new ApiKeyGuard(apiKeyService);
  });

  it('throws UnauthorizedException when Authorization header is missing', async () => {
    const ctx = makeExecutionContext(undefined);
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('throws UnauthorizedException when Authorization header is not a Bearer token', async () => {
    const ctx = makeExecutionContext('Basic some-base64');
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('throws UnauthorizedException when key does not start with sk_', async () => {
    const ctx = makeExecutionContext('Bearer AF_MCP_notAnIngestKey');
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('throws UnauthorizedException when key is not found or revoked', async () => {
    apiKeyService.resolveByPlaintext.mockResolvedValue(null);

    const ctx = makeExecutionContext('Bearer sk_' + 'A'.repeat(32));
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('returns 403 forbidden_key_type when an MCP key is presented to an ingest endpoint', async () => {
    const mcpKey = makeApiKey({ keyType: ApiKeyType.mcp, status: ApiKeyStatus.active });
    apiKeyService.resolveByPlaintext.mockResolvedValue({
      apiKey: mcpKey,
      project: makeProject() as never,
    });

    const ctx = makeExecutionContext('Bearer sk_' + 'B'.repeat(32));

    const forbiddenMatch: unknown = expect.arrayContaining([
      expect.objectContaining({ code: 'forbidden_key_type' }),
    ]);
    await expect(guard.canActivate(ctx)).rejects.toMatchObject({
      response: { errors: forbiddenMatch },
    });
    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });

  it('throws ForbiddenException with project_paused when project is not active', async () => {
    const ingestKey = makeApiKey({ keyType: ApiKeyType.ingest });
    apiKeyService.resolveByPlaintext.mockResolvedValue({
      apiKey: ingestKey,
      project: makeProject({ status: 'paused_manual' }) as never,
    });

    const ctx = makeExecutionContext('Bearer sk_' + 'C'.repeat(32));

    const pausedMatch: unknown = expect.arrayContaining([
      expect.objectContaining({ code: 'project_paused' }),
    ]);
    await expect(guard.canActivate(ctx)).rejects.toMatchObject({
      response: { errors: pausedMatch },
    });
  });

  it('returns true and sets req.project and req.apiKey when valid ingest key is provided', async () => {
    const ingestKey = makeApiKey({ keyType: ApiKeyType.ingest });
    const project = makeProject();
    apiKeyService.resolveByPlaintext.mockResolvedValue({
      apiKey: ingestKey,
      project: project as never,
    });

    const request = {
      headers: { authorization: 'Bearer sk_' + 'D'.repeat(32) },
    } as Record<string, unknown>;

    const ctx = {
      switchToHttp: () => ({
        getRequest: () => request,
      }),
    } as unknown as ExecutionContext;

    const result = await guard.canActivate(ctx);

    expect(result).toBe(true);
    expect(request['project']).toBe(project);
    expect(request['apiKey']).toBe(ingestKey);
  });
});
