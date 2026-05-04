import { NotFoundException } from '@nestjs/common';
import { McpResourcesRegistry, ForbiddenUriScopeError } from './mcp-resources.registry.js';
import { matchTemplate, parseAfUri } from '@ai-revenue-manager/mcp-tools';
import type { ToolHandlerCtx } from '@ai-revenue-manager/mcp-tools';

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const FOUNDER_ID = '00000000-0000-4000-8000-000000000002';

function makeCtx(
  overrides: Partial<ToolHandlerCtx & { scopes?: string[] }> = {},
): ToolHandlerCtx & { scopes?: string[] } {
  return {
    projectId: PROJECT_ID,
    founderId: FOUNDER_ID,
    executorKind: 'in-process',
    scopes: ['drafts:read', 'users:read'],
    ...overrides,
  };
}

function makePrisma(overrides: Record<string, Record<string, jest.Mock>> = {}) {
  const base = {
    project: { findUnique: jest.fn(), findFirst: jest.fn() },
    draft: { findMany: jest.fn(), count: jest.fn() },
    trackedUser: { findFirst: jest.fn() },
    emailSendLog: { groupBy: jest.fn() },
    reply: { count: jest.fn() },
  };
  return { ...base, ...overrides } as never;
}

describe('McpResourcesRegistry — template parsing and matching', () => {
  it('parseAfUri parses af://projects into zero segments', () => {
    const result = parseAfUri('af://projects');
    expect(result.scheme).toBe('af');
    expect(result.segments).toEqual(['projects']);
  });

  it('matchTemplate matches af://project/{id} against a concrete URI', () => {
    const params = matchTemplate('af://project/{id}', `af://project/${PROJECT_ID}`);
    expect(params).toEqual({ id: PROJECT_ID });
  });

  it('matchTemplate matches af://project/{id}/drafts', () => {
    const params = matchTemplate('af://project/{id}/drafts', `af://project/${PROJECT_ID}/drafts`);
    expect(params).toEqual({ id: PROJECT_ID });
  });

  it('matchTemplate matches af://draft/{id}', () => {
    const draftId = '00000000-0000-4000-8000-000000000099';
    const params = matchTemplate('af://draft/{id}', `af://draft/${draftId}`);
    expect(params).toEqual({ id: draftId });
  });

  it('matchTemplate matches af://user/{id}/profile', () => {
    const userId = '00000000-0000-4000-8000-000000000088';
    const params = matchTemplate('af://user/{id}/profile', `af://user/${userId}/profile`);
    expect(params).toEqual({ id: userId });
  });

  it('matchTemplate matches af://project/{id}/metrics/weekly', () => {
    const params = matchTemplate(
      'af://project/{id}/metrics/weekly',
      `af://project/${PROJECT_ID}/metrics/weekly`,
    );
    expect(params).toEqual({ id: PROJECT_ID });
  });

  it('matchTemplate returns null for segment count mismatch', () => {
    const params = matchTemplate('af://project/{id}', 'af://project/foo/bar');
    expect(params).toBeNull();
  });

  it('matchTemplate returns null for non-af:// URI', () => {
    const params = matchTemplate('af://project/{id}', 'https://example.com/project/123');
    expect(params).toBeNull();
  });
});

describe('McpResourcesRegistry — 6 templates registered', () => {
  let registry: McpResourcesRegistry;

  beforeEach(() => {
    registry = new McpResourcesRegistry(makePrisma());
    registry.onModuleInit();
  });

  it('registers exactly 6 templates', () => {
    expect(registry.registry.list()).toHaveLength(6);
  });

  it('matches af://projects', () => {
    const match = registry.registry.match('af://projects');
    expect(match).not.toBeNull();
    expect(match?.template.uriPattern).toBe('af://projects');
  });

  it('matches af://project/{id} for the caller project', () => {
    const match = registry.registry.match(`af://project/${PROJECT_ID}`);
    expect(match).not.toBeNull();
    expect(match?.params).toEqual({ id: PROJECT_ID });
  });

  it('matches af://project/{id}/drafts', () => {
    const match = registry.registry.match(`af://project/${PROJECT_ID}/drafts`);
    expect(match).not.toBeNull();
  });

  it('matches af://draft/{id}', () => {
    const match = registry.registry.match('af://draft/00000000-0000-4000-8000-000000000099');
    expect(match).not.toBeNull();
  });

  it('matches af://user/{id}/profile', () => {
    const match = registry.registry.match('af://user/00000000-0000-4000-8000-000000000088/profile');
    expect(match).not.toBeNull();
  });

  it('matches af://project/{id}/metrics/weekly', () => {
    const match = registry.registry.match(`af://project/${PROJECT_ID}/metrics/weekly`);
    expect(match).not.toBeNull();
  });

  it('returns null for an unrecognised URI', () => {
    const match = registry.registry.match('af://unknown/path/segment');
    expect(match).toBeNull();
  });
});

describe('McpResourcesRegistry — cross-project URI rejection', () => {
  let registry: McpResourcesRegistry;

  beforeEach(() => {
    registry = new McpResourcesRegistry(makePrisma());
    registry.onModuleInit();
  });

  const OTHER_PROJECT_ID = '99999999-0000-4000-8000-000000000001';

  it('throws ForbiddenUriScopeError for af://project/{id} with a foreign id', async () => {
    const match = registry.registry.match(`af://project/${OTHER_PROJECT_ID}`);
    expect(match).not.toBeNull();
    const ctx = makeCtx();
    await expect(match!.template.handler(match!.params, ctx)).rejects.toThrow(
      ForbiddenUriScopeError,
    );
  });

  it('throws ForbiddenUriScopeError for af://project/{id}/drafts with a foreign id', async () => {
    const match = registry.registry.match(`af://project/${OTHER_PROJECT_ID}/drafts`);
    expect(match).not.toBeNull();
    await expect(match!.template.handler(match!.params, makeCtx())).rejects.toThrow(
      ForbiddenUriScopeError,
    );
  });

  it('throws ForbiddenUriScopeError for af://project/{id}/metrics/weekly with a foreign id', async () => {
    const match = registry.registry.match(`af://project/${OTHER_PROJECT_ID}/metrics/weekly`);
    expect(match).not.toBeNull();
    await expect(match!.template.handler(match!.params, makeCtx())).rejects.toThrow(
      ForbiddenUriScopeError,
    );
  });

  it('ForbiddenUriScopeError has correct code property', () => {
    const err = new ForbiddenUriScopeError('af://project/foo');
    expect(err.code).toBe('forbidden_uri_scope');
    expect(err.name).toBe('ForbiddenUriScopeError');
  });
});

describe('McpResourcesRegistry — handler behaviour', () => {
  it('af://projects handler returns project in projects array', async () => {
    const fakeProject = { id: PROJECT_ID, name: 'Test', status: 'active' };
    const prisma = makePrisma({
      project: {
        findUnique: jest.fn().mockResolvedValue(fakeProject),
        findFirst: jest.fn(),
      },
    });
    const registry = new McpResourcesRegistry(prisma);
    registry.onModuleInit();

    const match = registry.registry.match('af://projects');
    const result = await match!.template.handler({}, makeCtx());
    const body = JSON.parse(result.text) as { projects: unknown[] };
    expect(body.projects).toHaveLength(1);
    expect(body.projects[0]).toMatchObject({ id: PROJECT_ID });
  });

  it('af://user/{id}/profile masks email when pii scope absent', async () => {
    const userId = '00000000-0000-4000-8000-000000000088';
    const prisma = makePrisma({
      trackedUser: {
        findFirst: jest.fn().mockResolvedValue({
          id: userId,
          email: 'alice@example.com',
          projectId: PROJECT_ID,
        }),
      },
    });
    const registry = new McpResourcesRegistry(prisma);
    registry.onModuleInit();

    const match = registry.registry.match(`af://user/${userId}/profile`);
    const ctx = makeCtx({ scopes: ['users:read'] });
    const result = await match!.template.handler(match!.params, ctx);
    const body = JSON.parse(result.text) as { user: { email: string } };
    expect(body.user.email).toBe('a***@example.com');
  });

  it('af://user/{id}/profile does not mask email when users:read:pii scope present', async () => {
    const userId = '00000000-0000-4000-8000-000000000088';
    const prisma = makePrisma({
      trackedUser: {
        findFirst: jest.fn().mockResolvedValue({
          id: userId,
          email: 'alice@example.com',
          projectId: PROJECT_ID,
        }),
      },
    });
    const registry = new McpResourcesRegistry(prisma);
    registry.onModuleInit();

    const match = registry.registry.match(`af://user/${userId}/profile`);
    const ctx = makeCtx({ scopes: ['users:read:pii'] });
    const result = await match!.template.handler(match!.params, ctx);
    const body = JSON.parse(result.text) as { user: { email: string } };
    expect(body.user.email).toBe('alice@example.com');
  });

  it('af://draft/{id} throws NotFoundException when draft not found', async () => {
    const prisma = makePrisma({
      draft: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
    });
    const registry = new McpResourcesRegistry(prisma);
    registry.onModuleInit();

    const draftId = '00000000-0000-4000-8000-000000000099';
    const match = registry.registry.match(`af://draft/${draftId}`);
    await expect(match!.template.handler(match!.params, makeCtx())).rejects.toThrow(
      NotFoundException,
    );
  });
});
