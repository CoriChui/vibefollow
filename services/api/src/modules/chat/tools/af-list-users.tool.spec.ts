/**
 * Unit tests for af_list_users tool.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { afListUsersTool } from './af-list-users.tool.js';
import type { ToolHandlerCtx } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

// ── Helpers ────────────────────────────────────────────────────────────────────

function makeTrackedUserRow(
  overrides: Partial<{
    id: string;
    externalUserId: string;
    email: string;
    lifecycleStage: string;
    engagementScore: number;
    lastEventAt: Date | null;
    createdAt: Date;
  }> = {},
) {
  return {
    id: overrides.id ?? 'user-uuid-1',
    externalUserId: overrides.externalUserId ?? 'ext-001',
    email: overrides.email ?? 'test@example.com',
    lifecycleStage: overrides.lifecycleStage ?? 'onboarding',
    engagementScore: overrides.engagementScore ?? 42,
    lastEventAt: overrides.lastEventAt ?? new Date('2026-01-01T10:00:00Z'),
    createdAt: overrides.createdAt ?? new Date('2026-01-01T00:00:00Z'),
  };
}

function makeCtx(services: Partial<ChatToolServices> = {}): ToolHandlerCtx {
  return {
    projectId: 'proj-1',
    founderId: 'founder-1',
    executorKind: 'in-process',
    services: {
      trackedUsers: {
        listForProject: jest.fn().mockResolvedValue({ data: [], total: 0 }),
      },
      rag: {} as ChatToolServices['rag'],
      embedding: {} as ChatToolServices['embedding'],
      prisma: {} as ChatToolServices['prisma'],
      ...services,
    },
  };
}

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('af_list_users tool', () => {
  it('has correct metadata', () => {
    expect(afListUsersTool.name).toBe('af_list_users');
    expect(afListUsersTool.destructive).toBe(false);
    expect(afListUsersTool.confirmationRequired).toBe(false);
    expect(afListUsersTool.scopes).toContain('read:*');
  });

  describe('handler', () => {
    it('calls listForProject with projectId from ctx', async () => {
      const listForProject = jest.fn().mockResolvedValue({ data: [], total: 0 });
      const ctx = makeCtx({
        trackedUsers: { listForProject } as unknown as ChatToolServices['trackedUsers'],
      });

      await afListUsersTool.handler({ limit: 20 }, ctx);

      expect(listForProject).toHaveBeenCalledWith(
        'proj-1',
        expect.objectContaining({ offset: 0, limit: 20 }),
      );
    });

    it('forwards search arg to listForProject', async () => {
      const listForProject = jest.fn().mockResolvedValue({ data: [], total: 0 });
      const ctx = makeCtx({
        trackedUsers: { listForProject } as unknown as ChatToolServices['trackedUsers'],
      });

      await afListUsersTool.handler({ search: 'alice', limit: 20 }, ctx);

      expect(listForProject).toHaveBeenCalledWith(
        'proj-1',
        expect.objectContaining({ search: 'alice' }),
      );
    });

    it('forwards lifecycleStage filter to listForProject', async () => {
      const listForProject = jest.fn().mockResolvedValue({ data: [], total: 0 });
      const ctx = makeCtx({
        trackedUsers: { listForProject } as unknown as ChatToolServices['trackedUsers'],
      });

      await afListUsersTool.handler({ lifecycleStage: 'onboarding', limit: 20 }, ctx);

      expect(listForProject).toHaveBeenCalledWith(
        'proj-1',
        expect.objectContaining({ lifecycleStage: 'onboarding' }),
      );
    });

    it('returns rowCount and users array', async () => {
      const user = makeTrackedUserRow();
      const listForProject = jest.fn().mockResolvedValue({ data: [user], total: 1 });
      const ctx = makeCtx({
        trackedUsers: { listForProject } as unknown as ChatToolServices['trackedUsers'],
      });

      const result = await afListUsersTool.handler({ limit: 20 }, ctx);

      expect(result).toMatchObject({
        rowCount: 1,
        users: [
          {
            id: 'user-uuid-1',
            externalId: 'ext-001',
            email: 'test@example.com',
            lifecycleStage: 'onboarding',
          },
        ],
      });
    });

    it('returns empty users array when no users found', async () => {
      const ctx = makeCtx();

      const result = await afListUsersTool.handler({ limit: 20 }, ctx);

      expect(result.rowCount).toBe(0);
      expect(result.users).toHaveLength(0);
    });

    it('always filters by projectId (uses ctx.projectId)', async () => {
      const listForProject = jest.fn().mockResolvedValue({ data: [], total: 0 });
      const ctx: ToolHandlerCtx = {
        projectId: 'different-proj',
        founderId: 'founder-1',
        executorKind: 'in-process',
        services: { trackedUsers: { listForProject } },
      };

      await afListUsersTool.handler({ limit: 5 }, ctx);

      expect(listForProject).toHaveBeenCalledWith('different-proj', expect.any(Object));
    });

    it('handles null lastEventAt gracefully', async () => {
      // Explicitly create a user with null lastEventAt
      const user = {
        id: 'user-uuid-null',
        externalUserId: 'ext-null',
        email: 'null@example.com',
        lifecycleStage: 'signed_up',
        engagementScore: 0,
        lastEventAt: null,
        createdAt: new Date('2026-01-01T00:00:00Z'),
      };
      const listForProject = jest.fn().mockResolvedValue({ data: [user], total: 1 });
      const ctx = makeCtx({
        trackedUsers: { listForProject } as unknown as ChatToolServices['trackedUsers'],
      });

      const result = await afListUsersTool.handler({ limit: 20 }, ctx);

      expect(result.users[0]?.lastEventAt).toBeNull();
    });
  });
});
