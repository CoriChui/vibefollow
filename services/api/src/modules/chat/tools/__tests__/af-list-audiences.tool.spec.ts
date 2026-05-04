/**
 * Unit tests for af_list_audiences tool.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import type { ToolHandlerCtx } from '@ai-revenue-manager/mcp-tools';
import { afListAudiencesTool } from '../af-list-audiences.tool.js';
import type { ChatToolServices } from '../../chat.types.js';

function makeCtx(services: Partial<ChatToolServices> = {}): ToolHandlerCtx {
  return {
    projectId: 'proj-1',
    founderId: 'founder-1',
    executorKind: 'in-process',
    idempotencyKey: undefined,
    services: {
      trackedUsers: {} as ChatToolServices['trackedUsers'],
      rag: {} as ChatToolServices['rag'],
      embedding: {} as ChatToolServices['embedding'],
      prisma: {} as ChatToolServices['prisma'],
      ...services,
    },
  };
}

describe('af_list_audiences tool metadata', () => {
  it('is non-destructive and requires no confirmation', () => {
    expect(afListAudiencesTool.name).toBe('af_list_audiences');
    expect(afListAudiencesTool.destructive).toBe(false);
    expect(afListAudiencesTool.confirmationRequired).toBe(false);
    expect(afListAudiencesTool.scopes).toContain('read:*');
  });
});

describe('af_list_audiences handler', () => {
  it('returns audiences list from audiencesService', async () => {
    const now = new Date();
    const audiences = [
      { id: 'aud-1', name: 'Trial Users', cachedCount: 42, cachedAt: now, createdAt: now },
      { id: 'aud-2', name: 'Enterprise', cachedCount: 10, cachedAt: now, createdAt: now },
    ];
    const audiencesServiceMock = {
      list: jest.fn().mockResolvedValue(audiences),
    };
    const ctx = makeCtx({ audiencesService: audiencesServiceMock as never });

    const result = await afListAudiencesTool.handler({}, ctx);

    expect((result as { audiences: unknown[] }).audiences).toHaveLength(2);
    expect((result as { audiences: Array<{ audienceId: string }> }).audiences[0].audienceId).toBe(
      'aud-1',
    );
    expect(audiencesServiceMock.list).toHaveBeenCalledWith({
      projectId: 'proj-1',
      founderId: 'founder-1',
    });
  });

  it('caps results at 50', async () => {
    const audiences = Array.from({ length: 60 }, (_, i) => ({
      id: `aud-${i}`,
      name: `Audience ${i}`,
      cachedCount: i,
      cachedAt: new Date(),
      createdAt: new Date(),
    }));
    const audiencesServiceMock = { list: jest.fn().mockResolvedValue(audiences) };
    const ctx = makeCtx({ audiencesService: audiencesServiceMock as never });

    const result = await afListAudiencesTool.handler({}, ctx);

    expect((result as { audiences: unknown[] }).audiences).toHaveLength(50);
  });

  it('returns empty array when no audiences exist', async () => {
    const audiencesServiceMock = { list: jest.fn().mockResolvedValue([]) };
    const ctx = makeCtx({ audiencesService: audiencesServiceMock as never });

    const result = await afListAudiencesTool.handler({}, ctx);

    expect((result as { audiences: unknown[] }).audiences).toHaveLength(0);
  });

  it('throws if audiencesService is not wired', async () => {
    const ctx = makeCtx({});

    await expect(afListAudiencesTool.handler({}, ctx)).rejects.toThrow(
      'audiencesService is required',
    );
  });
});
