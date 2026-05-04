/**
 * McpRateLimitGuard unit tests
 *
 * Coverage:
 * 1. Returns true when rate limit allows the request
 * 2. Throws HttpException 429 with error envelope when rate limited
 * 3. Sets Retry-After header on 429 response
 * 4. Throws UnauthorizedException when apiKey is missing (McpKeyAuthGuard not run first)
 * 5. Derives 'resource' kind for /resources/ routes
 * 6. Derives 'tool' kind for /tools/:toolName routes
 */

import { ExecutionContext, HttpException, UnauthorizedException } from '@nestjs/common';
import type { ApiKey } from '@prisma/client';
import { McpRateLimitGuard } from './mcp-rate-limit.guard.js';
import { McpRateLimitService } from './mcp-rate-limit.service.js';
import type { McpRateLimitResult } from './mcp-rate-limit.service.js';

function makeApiKey(overrides: Partial<ApiKey> = {}): ApiKey {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    projectId: '00000000-0000-4000-8000-000000000002',
    name: 'Test Key',
    keyHash: 'fakehash',
    last4: 'abcd',
    status: 'active',
    keyType: 'mcp',
    scopes: [],
    lastUsedAt: null,
    createdAt: new Date(),
    revokedAt: null,
    ...overrides,
  };
}

function makeContext(opts: { apiKey?: ApiKey; path?: string; params?: Record<string, string> }): {
  ctx: ExecutionContext;
  responseHeaders: Record<string, string>;
} {
  const responseHeaders: Record<string, string> = {};
  const request = {
    apiKey: opts.apiKey,
    path: opts.path ?? '/api/internal/mcp/tools/af_list_users',
    url: opts.path ?? '/api/internal/mcp/tools/af_list_users',
    params: opts.params ?? { toolName: 'af_list_users' },
  };
  const response = {
    setHeader: (name: string, value: string) => {
      responseHeaders[name] = value;
    },
  };
  const ctx = {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as unknown as ExecutionContext;
  return { ctx, responseHeaders };
}

describe('McpRateLimitGuard', () => {
  let guard: McpRateLimitGuard;
  let mockService: jest.Mocked<McpRateLimitService>;

  beforeEach(() => {
    mockService = {
      checkAndConsume: jest.fn(),
    } as unknown as jest.Mocked<McpRateLimitService>;

    guard = new McpRateLimitGuard(mockService);
  });

  it('returns true when rate limit allows the request', async () => {
    mockService.checkAndConsume.mockResolvedValue({ allowed: true });
    const { ctx } = makeContext({ apiKey: makeApiKey() });
    const result = await guard.canActivate(ctx);
    expect(result).toBe(true);
  });

  it('throws HttpException 429 when rate limited', async () => {
    const rateLimitResult: McpRateLimitResult = {
      allowed: false,
      retryAfterSeconds: 45,
      scope: 'tool',
    };
    mockService.checkAndConsume.mockResolvedValue(rateLimitResult);
    const { ctx } = makeContext({ apiKey: makeApiKey() });

    await expect(guard.canActivate(ctx)).rejects.toThrow(HttpException);
    try {
      await guard.canActivate(ctx);
    } catch (err) {
      if (err instanceof HttpException) {
        expect(err.getStatus()).toBe(429);
        const body = err.getResponse() as {
          errors: Array<{ code: string; retryAfter: number; scope: string }>;
        };
        expect(body.errors[0].code).toBe('rate_limit_exceeded');
        expect(body.errors[0].retryAfter).toBe(45);
        expect(body.errors[0].scope).toBe('tool');
      }
    }
  });

  it('sets Retry-After header on 429 response', async () => {
    mockService.checkAndConsume.mockResolvedValue({
      allowed: false,
      retryAfterSeconds: 30,
      scope: 'key',
    });
    const { ctx, responseHeaders } = makeContext({ apiKey: makeApiKey() });

    await expect(guard.canActivate(ctx)).rejects.toThrow(HttpException);
    expect(responseHeaders['Retry-After']).toBe('30');
  });

  it('defaults Retry-After to 60 when retryAfterSeconds is absent', async () => {
    mockService.checkAndConsume.mockResolvedValue({ allowed: false, scope: 'tool' });
    const { ctx, responseHeaders } = makeContext({ apiKey: makeApiKey() });

    await expect(guard.canActivate(ctx)).rejects.toThrow(HttpException);
    expect(responseHeaders['Retry-After']).toBe('60');
  });

  it('throws UnauthorizedException when apiKey is missing on the request', async () => {
    const { ctx } = makeContext({ apiKey: undefined });

    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
    expect(mockService.checkAndConsume).not.toHaveBeenCalled();
  });

  it('passes kind=tool for /tools/:toolName routes', async () => {
    mockService.checkAndConsume.mockResolvedValue({ allowed: true });
    const { ctx } = makeContext({
      apiKey: makeApiKey(),
      path: '/api/internal/mcp/tools/af_list_users',
      params: { toolName: 'af_list_users' },
    });

    await guard.canActivate(ctx);
    expect(mockService.checkAndConsume).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'tool', toolName: 'af_list_users' }),
    );
  });

  it('passes kind=resource for /resources/read routes', async () => {
    mockService.checkAndConsume.mockResolvedValue({ allowed: true });
    const { ctx } = makeContext({
      apiKey: makeApiKey(),
      path: '/api/internal/mcp/resources/read',
      params: {},
    });

    await guard.canActivate(ctx);
    expect(mockService.checkAndConsume).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'resource' }),
    );
  });

  it('passes apiKeyId from req.apiKey.id to the service', async () => {
    mockService.checkAndConsume.mockResolvedValue({ allowed: true });
    const key = makeApiKey({ id: 'abc-def-123' });
    const { ctx } = makeContext({ apiKey: key });

    await guard.canActivate(ctx);
    expect(mockService.checkAndConsume).toHaveBeenCalledWith(
      expect.objectContaining({ apiKeyId: 'abc-def-123' }),
    );
  });
});
