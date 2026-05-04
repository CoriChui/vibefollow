/**
 * Unit tests for the 11 write tools + cohort estimator + AgentActionWriter.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * Tests grouped by:
 *   1. cohort-estimator: estimateCohortSize / assertCohortWithinLimit
 *   2. AgentActionWriter: transactional logging, rollback on error
 *   3. af_pause_user / af_resume_user: single + cohort paths
 *   4. af_approve_draft / af_edit_draft / af_skip_draft / af_postpone_draft
 *   5. af_change_settings
 *   6. af_revoke_api_key
 *   7. af_pause_project / af_resume_project
 */

import type { ToolHandlerCtx } from '@ai-revenue-manager/mcp-tools';
import type { Prisma } from '@prisma/client';
import {
  estimateCohortSize,
  assertCohortWithinLimit,
  CohortTooLargeError,
  MAX_BULK_OPERATIONS,
} from '../cohort-estimator.js';
import { AgentActionWriter } from '../../agent-action-writer.service.js';
import { afPauseUserTool } from '../af-pause-user.tool.js';
import { afResumeUserTool } from '../af-resume-user.tool.js';
import { afApproveDraftTool } from '../af-approve-draft.tool.js';
import { afEditDraftTool } from '../af-edit-draft.tool.js';
import { afSkipDraftTool } from '../af-skip-draft.tool.js';
import { afPostponeDraftTool } from '../af-postpone-draft.tool.js';
import { afChangeSettingsTool } from '../af-change-settings.tool.js';
import { afRevokeApiKeyTool } from '../af-revoke-api-key.tool.js';
import { afPauseProjectTool } from '../af-pause-project.tool.js';
import { afResumeProjectTool } from '../af-resume-project.tool.js';
import type { ChatToolServices } from '../../chat.types.js';

// ── Shared helpers ─────────────────────────────────────────────────────────────

function makeCtx(services: Partial<ChatToolServices> = {}): ToolHandlerCtx {
  return {
    projectId: 'proj-1',
    founderId: 'founder-1',
    executorKind: 'in-process',
    idempotencyKey: 'idem-key-1',
    services: {
      trackedUsers: {} as ChatToolServices['trackedUsers'],
      rag: {} as ChatToolServices['rag'],
      embedding: {} as ChatToolServices['embedding'],
      prisma: {} as ChatToolServices['prisma'],
      ...services,
    },
  };
}

// ── 1. Cohort Estimator ───────────────────────────────────────────────────────

describe('cohort-estimator', () => {
  describe('estimateCohortSize', () => {
    it('counts all users in project when no filter', async () => {
      const prisma = {
        trackedUser: { count: jest.fn().mockResolvedValue(42) },
      };
      const result = await estimateCohortSize(prisma as never, 'proj-1', {});
      expect(result).toBe(42);
      expect(prisma.trackedUser.count).toHaveBeenCalledWith({
        where: { projectId: 'proj-1' },
      });
    });

    it('filters by lifecycleStage', async () => {
      const prisma = {
        trackedUser: { count: jest.fn().mockResolvedValue(10) },
      };
      await estimateCohortSize(prisma as never, 'proj-1', { lifecycleStage: 'at_risk' });
      expect(prisma.trackedUser.count).toHaveBeenCalledWith({
        where: { projectId: 'proj-1', lifecycleStage: 'at_risk' },
      });
    });

    it('filters by inactiveDays using lastEventAt', async () => {
      const prisma = {
        trackedUser: { count: jest.fn().mockResolvedValue(5) },
      };
      await estimateCohortSize(prisma as never, 'proj-1', { inactiveDays: 30 });
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      const callArgs: unknown[] = jest.mocked(prisma.trackedUser.count).mock.calls[0];
      const call = callArgs[0] as { where: Prisma.TrackedUserWhereInput };
      expect(call.where.lastEventAt).toBeDefined();
      // lastEventAt.lte should be roughly 30 days ago
      const lte = (call.where.lastEventAt as { lte: Date }).lte;
      expect(lte).toBeInstanceOf(Date);
      const diffDays = (Date.now() - lte.getTime()) / (1000 * 60 * 60 * 24);
      expect(diffDays).toBeGreaterThanOrEqual(29);
      expect(diffDays).toBeLessThanOrEqual(31);
    });
  });

  describe('assertCohortWithinLimit', () => {
    it('returns count when below MAX_BULK_OPERATIONS', async () => {
      const prisma = {
        trackedUser: { count: jest.fn().mockResolvedValue(199) },
      };
      const count = await assertCohortWithinLimit(prisma as never, 'proj-1', {});
      expect(count).toBe(199);
    });

    it('returns count when exactly MAX_BULK_OPERATIONS', async () => {
      const prisma = {
        trackedUser: { count: jest.fn().mockResolvedValue(MAX_BULK_OPERATIONS) },
      };
      const count = await assertCohortWithinLimit(prisma as never, 'proj-1', {});
      expect(count).toBe(200);
    });

    it('throws CohortTooLargeError when above MAX_BULK_OPERATIONS', async () => {
      const prisma = {
        trackedUser: { count: jest.fn().mockResolvedValue(201) },
      };
      await expect(assertCohortWithinLimit(prisma as never, 'proj-1', {})).rejects.toThrow(
        CohortTooLargeError,
      );
    });

    it('CohortTooLargeError includes the actual count and code', async () => {
      const prisma = {
        trackedUser: { count: jest.fn().mockResolvedValue(500) },
      };
      await expect(assertCohortWithinLimit(prisma as never, 'proj-1', {})).rejects.toMatchObject({
        count: 500,
        code: 'cohort_too_large',
      });
    });
  });
});

// ── 2. AgentActionWriter ──────────────────────────────────────────────────────

describe('AgentActionWriter', () => {
  function makeWriter() {
    let txClient: Record<string, unknown>;
    const agentActionCreate = jest.fn().mockResolvedValue({ id: 'action-uuid' });

    const transaction = jest
      .fn()
      .mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => {
        txClient = {
          agentAction: { create: agentActionCreate },
          trackedUser: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
        };
        return cb(txClient);
      });

    const prisma = { $transaction: transaction };
    const writer = new AgentActionWriter(prisma as never);
    return { writer, prisma, agentActionCreate };
  }

  it('creates AgentAction row in the same transaction as mutation', async () => {
    const { writer, agentActionCreate } = makeWriter();

    await writer.execute({
      surface: 'in_app_chat',
      projectId: 'proj-1',
      founderId: 'founder-1',
      toolName: 'test_tool',
      args: { foo: 'bar' },
      beforeStateLoader: (_tx) => Promise.resolve({ before: true }),
      mutator: (_tx, _before) => Promise.resolve({ after: true }),
    });

    expect(agentActionCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({
          toolName: 'test_tool',
          status: 'executed',
          requiresApproval: true,
          beforeState: { before: true },
          afterState: { after: true },
        }),
      }),
    );
  });

  it('returns before, after, and agentActionId', async () => {
    const { writer } = makeWriter();

    const result = await writer.execute({
      surface: 'in_app_chat',
      projectId: 'proj-1',
      founderId: 'founder-1',
      toolName: 'test_tool',
      args: {},
      beforeStateLoader: (_tx) => Promise.resolve({ x: 1 }),
      mutator: (_tx, _before) => Promise.resolve({ y: 2 }),
    });

    expect(result.before).toEqual({ x: 1 });
    expect(result.after).toEqual({ y: 2 });
    expect(result.agentActionId).toBe('action-uuid');
  });

  it('rolls back if mutator throws (no AgentAction row created)', async () => {
    let agentActionCreateCalled = false;
    let txClient: Record<string, unknown>;

    const transaction = jest
      .fn()
      .mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => {
        txClient = {
          agentAction: {
            create: jest.fn().mockImplementation(() => {
              agentActionCreateCalled = true;
              return Promise.resolve({ id: 'action-uuid' });
            }),
          },
        };
        return cb(txClient);
      });

    const prisma = { $transaction: transaction };
    const writer = new AgentActionWriter(prisma as never);

    await expect(
      writer.execute({
        surface: 'in_app_chat',
        projectId: 'proj-1',
        founderId: 'founder-1',
        toolName: 'test_tool',
        args: {},
        beforeStateLoader: (_tx) => Promise.resolve({}),
        mutator: (_tx, _before) => Promise.reject(new Error('mutator failed')),
      }),
    ).rejects.toThrow('mutator failed');

    // agentAction.create is called AFTER mutator — since mutator threw, it was never reached
    expect(agentActionCreateCalled).toBe(false);
  });

  it('passes idempotencyKey and sessionId to AgentAction row', async () => {
    const { writer, agentActionCreate } = makeWriter();

    await writer.execute({
      surface: 'mcp_stdio',
      projectId: 'proj-1',
      founderId: 'founder-1',
      sessionId: 'sess-uuid',
      toolName: 'test_tool',
      args: {},
      idempotencyKey: 'my-key',
      beforeStateLoader: () => Promise.resolve({}),
      mutator: () => Promise.resolve({}),
    });

    expect(agentActionCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({
          surface: 'mcp_stdio',
          sessionId: 'sess-uuid',
          idempotencyKey: 'my-key',
        }),
      }),
    );
  });
});

// ── 3. af_pause_user / af_resume_user ────────────────────────────────────────

function makePauseUserServices(userCount = 1, updateCount = 1): ChatToolServices {
  const agentAction = { id: 'action-1' };
  const txMock = {
    trackedUser: {
      findFirst: jest.fn().mockResolvedValue({ id: 'user-1', manuallyDisabled: false }),
      updateMany: jest.fn().mockResolvedValue({ count: updateCount }),
    },
    agentAction: { create: jest.fn().mockResolvedValue(agentAction) },
  };
  const prismaMock = {
    $transaction: jest
      .fn()
      .mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
    trackedUser: { count: jest.fn().mockResolvedValue(userCount) },
  };

  const agentActionWriter = new AgentActionWriter(prismaMock as never);

  return {
    trackedUsers: {} as ChatToolServices['trackedUsers'],
    rag: {} as ChatToolServices['rag'],
    embedding: {} as ChatToolServices['embedding'],
    prisma: prismaMock as never,
    agentActionWriter,
  };
}

describe('af_pause_user tool', () => {
  it('has correct metadata', () => {
    expect(afPauseUserTool.name).toBe('af_pause_user');
    expect(afPauseUserTool.destructive).toBe(true);
    expect(afPauseUserTool.confirmationRequired).toBe(true);
    expect(afPauseUserTool.idempotencyRequired).toBe(true);
    expect(afPauseUserTool.scopes).toContain('users:write');
  });

  it('single mode: pauses user and returns agentActionId', async () => {
    const services = makePauseUserServices(1, 1);
    const ctx = makeCtx(services);

    const result = await afPauseUserTool.handler(
      { mode: 'single', userId: '00000000-0000-4000-8000-000000000001' },
      ctx,
    );

    expect(result).toMatchObject({ paused: 1 });
    expect((result as { agentActionId: string }).agentActionId).toBeDefined();
  });

  it('cohort mode: returns cohort_too_large when estimate exceeds 200', async () => {
    const services = makePauseUserServices(201, 0);
    const ctx = makeCtx(services);

    const result = await afPauseUserTool.handler(
      { mode: 'cohort', cohort: { lifecycleStage: 'at_risk' } },
      ctx,
    );

    expect((result as { error: string }).error).toBe('cohort_too_large');
    expect((result as { count: number }).count).toBe(201);
  });

  it('cohort mode: pauses matched users', async () => {
    const services = makePauseUserServices(50, 50);
    const ctx = makeCtx(services);

    const result = await afPauseUserTool.handler({ mode: 'cohort', cohort: {} }, ctx);

    expect((result as { paused: number }).paused).toBe(50);
  });

  it('cohort mode: returns 0 paused when no users match', async () => {
    const services = makePauseUserServices(0, 0);
    const ctx = makeCtx(services);

    const result = await afPauseUserTool.handler(
      { mode: 'cohort', cohort: { lifecycleStage: 'churned' } },
      ctx,
    );

    expect((result as { paused: number }).paused).toBe(0);
  });
});

describe('af_resume_user tool', () => {
  it('has correct metadata', () => {
    expect(afResumeUserTool.name).toBe('af_resume_user');
    expect(afResumeUserTool.destructive).toBe(true);
    expect(afResumeUserTool.confirmationRequired).toBe(true);
  });

  it('single mode: resumes user', async () => {
    const services = makePauseUserServices(1, 1);
    const ctx = makeCtx(services);

    const result = await afResumeUserTool.handler(
      { mode: 'single', userId: '00000000-0000-4000-8000-000000000001' },
      ctx,
    );

    expect((result as { resumed: number }).resumed).toBe(1);
  });

  it('cohort mode: returns cohort_too_large when estimate exceeds 200', async () => {
    const services = makePauseUserServices(999, 0);
    const ctx = makeCtx(services);

    const result = await afResumeUserTool.handler({ mode: 'cohort', cohort: {} }, ctx);

    expect((result as { error: string }).error).toBe('cohort_too_large');
  });
});

// ── 4. Draft tools ────────────────────────────────────────────────────────────

function makeDraftServices(
  draftRow: Record<string, unknown> = { id: 'draft-1', status: 'pending' },
): ChatToolServices {
  const draftsService = {
    approve: jest.fn().mockResolvedValue({ id: 'draft-1', status: 'approved' }),
    edit: jest.fn().mockResolvedValue({
      id: 'draft-1',
      status: 'edited',
      subject: 'New subject',
      editedAt: new Date(),
    }),
    skip: jest.fn().mockResolvedValue({ id: 'draft-1', status: 'skipped', skippedAt: new Date() }),
    postpone: jest.fn().mockResolvedValue({
      id: 'draft-1',
      status: 'postponed',
      deadlineAt: new Date(),
      postponedAt: new Date(),
    }),
  };

  const txMock = {
    draft: {
      findUnique: jest.fn().mockResolvedValue(draftRow),
    },
    agentAction: { create: jest.fn().mockResolvedValue({ id: 'action-1' }) },
  };
  const prismaMock = {
    $transaction: jest
      .fn()
      .mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
  };

  const agentActionWriter = new AgentActionWriter(prismaMock as never);

  return {
    trackedUsers: {} as ChatToolServices['trackedUsers'],
    rag: {} as ChatToolServices['rag'],
    embedding: {} as ChatToolServices['embedding'],
    prisma: prismaMock as never,
    drafts: draftsService as never,
    agentActionWriter,
  };
}

describe('af_approve_draft tool', () => {
  it('has correct metadata', () => {
    expect(afApproveDraftTool.name).toBe('af_approve_draft');
    expect(afApproveDraftTool.destructive).toBe(true);
    expect(afApproveDraftTool.confirmationRequired).toBe(true);
  });

  it('happy path: calls approve and returns status', async () => {
    const services = makeDraftServices();
    const ctx = makeCtx(services);

    const result = await afApproveDraftTool.handler(
      { draftId: '00000000-0000-4000-8000-000000000001' },
      ctx,
    );

    expect(services.drafts!.approve).toHaveBeenCalledWith(
      'founder-1',
      '00000000-0000-4000-8000-000000000001',
    );
    expect((result as { status: string }).status).toBe('approved');
    expect((result as { agentActionId: string }).agentActionId).toBeDefined();
  });
});

describe('af_edit_draft tool', () => {
  it('has correct metadata', () => {
    expect(afEditDraftTool.name).toBe('af_edit_draft');
    expect(afEditDraftTool.destructive).toBe(true);
    expect(afEditDraftTool.confirmationRequired).toBe(true);
  });

  it('happy path: calls edit with changed fields', async () => {
    const services = makeDraftServices();
    const ctx = makeCtx(services);

    const result = await afEditDraftTool.handler(
      { draftId: '00000000-0000-4000-8000-000000000001', subject: 'New subject' },
      ctx,
    );

    expect(services.drafts!.edit).toHaveBeenCalledWith(
      'founder-1',
      '00000000-0000-4000-8000-000000000001',
      expect.objectContaining({ subject: 'New subject' }),
    );
    expect((result as { status: string }).status).toBe('edited');
  });
});

describe('af_skip_draft tool', () => {
  it('has correct metadata', () => {
    expect(afSkipDraftTool.name).toBe('af_skip_draft');
    expect(afSkipDraftTool.destructive).toBe(true);
    expect(afSkipDraftTool.confirmationRequired).toBe(true);
  });

  it('happy path: calls skip and returns skipped status', async () => {
    const services = makeDraftServices();
    const ctx = makeCtx(services);

    const result = await afSkipDraftTool.handler(
      { draftId: '00000000-0000-4000-8000-000000000001' },
      ctx,
    );

    expect(services.drafts!.skip).toHaveBeenCalledWith(
      'founder-1',
      '00000000-0000-4000-8000-000000000001',
    );
    expect((result as { status: string }).status).toBe('skipped');
  });
});

describe('af_postpone_draft tool', () => {
  it('has correct metadata', () => {
    expect(afPostponeDraftTool.name).toBe('af_postpone_draft');
    expect(afPostponeDraftTool.destructive).toBe(true);
    expect(afPostponeDraftTool.confirmationRequired).toBe(true);
  });

  it('happy path: calls postpone with hours', async () => {
    const services = makeDraftServices();
    const ctx = makeCtx(services);

    const result = await afPostponeDraftTool.handler(
      { draftId: '00000000-0000-4000-8000-000000000001', hours: 4 },
      ctx,
    );

    expect(services.drafts!.postpone).toHaveBeenCalledWith(
      'founder-1',
      '00000000-0000-4000-8000-000000000001',
      { hours: 4 },
    );
    expect((result as { status: string }).status).toBe('postponed');
    expect((result as { newDeadlineAt: string }).newDeadlineAt).toBeDefined();
  });
});

// ── 5. af_change_settings ─────────────────────────────────────────────────────

describe('af_change_settings tool', () => {
  it('has correct metadata', () => {
    expect(afChangeSettingsTool.name).toBe('af_change_settings');
    expect(afChangeSettingsTool.destructive).toBe(true);
    expect(afChangeSettingsTool.confirmationRequired).toBe(true);
    expect(afChangeSettingsTool.scopes).toContain('settings:write');
  });

  it('happy path: calls updateForProject with mapped dto', async () => {
    const updatedSettings = {
      autoSendEnabled: false,
      deadlineHours: 4,
      quietHoursStart: 22,
      quietHoursEnd: 8,
      frequencyPreset: 'balanced',
      replyTo: null,
    };
    const settingsService = {
      getForProject: jest.fn().mockResolvedValue({ autoSendEnabled: true, deadlineHours: 3 }),
      updateForProject: jest.fn().mockResolvedValue(updatedSettings),
    };

    const txMock = {
      agentAction: { create: jest.fn().mockResolvedValue({ id: 'action-1' }) },
    };
    const prismaMock = {
      $transaction: jest
        .fn()
        .mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
    };
    const agentActionWriter = new AgentActionWriter(prismaMock as never);

    const services: ChatToolServices = {
      trackedUsers: {} as ChatToolServices['trackedUsers'],
      rag: {} as ChatToolServices['rag'],
      embedding: {} as ChatToolServices['embedding'],
      prisma: prismaMock as never,
      settings: settingsService as never,
      agentActionWriter,
    };

    const ctx = makeCtx(services);
    const result = await afChangeSettingsTool.handler(
      { autoSendEnabled: false, deadlineHours: 4 },
      ctx,
    );

    expect(settingsService.updateForProject).toHaveBeenCalledWith(
      'proj-1',
      expect.objectContaining({ autoSendEnabled: false, deadlineHours: 4 }),
    );
    expect((result as { updated: unknown }).updated).toEqual(updatedSettings);
  });
});

// ── 6. af_revoke_api_key ─────────────────────────────────────────────────────

describe('af_revoke_api_key tool', () => {
  it('has correct metadata', () => {
    expect(afRevokeApiKeyTool.name).toBe('af_revoke_api_key');
    expect(afRevokeApiKeyTool.destructive).toBe(true);
    expect(afRevokeApiKeyTool.confirmationRequired).toBe(true);
    expect(afRevokeApiKeyTool.scopes).toContain('api_keys:write');
  });

  it('happy path: calls revoke and returns revoked status', async () => {
    const apiKeyService = {
      revoke: jest.fn().mockResolvedValue(undefined),
    };

    const txMock = {
      apiKey: {
        findFirst: jest.fn().mockResolvedValue({ id: 'key-1', name: 'Test Key', status: 'active' }),
      },
      agentAction: { create: jest.fn().mockResolvedValue({ id: 'action-1' }) },
    };
    const prismaMock = {
      $transaction: jest
        .fn()
        .mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
    };
    const agentActionWriter = new AgentActionWriter(prismaMock as never);

    const services: ChatToolServices = {
      trackedUsers: {} as ChatToolServices['trackedUsers'],
      rag: {} as ChatToolServices['rag'],
      embedding: {} as ChatToolServices['embedding'],
      prisma: prismaMock as never,
      apiKeys: apiKeyService as never,
      agentActionWriter,
    };

    const ctx = makeCtx(services);
    const result = await afRevokeApiKeyTool.handler(
      { apiKeyId: '00000000-0000-4000-8000-000000000001' },
      ctx,
    );

    expect(apiKeyService.revoke).toHaveBeenCalledWith(
      'proj-1',
      '00000000-0000-4000-8000-000000000001',
    );
    expect((result as { status: string }).status).toBe('revoked');
  });
});

// ── 7. af_pause_project / af_resume_project ───────────────────────────────────

function makeProjectServices(projectStatus = 'active'): ChatToolServices {
  const txMock = {
    project: {
      findFirst: jest.fn().mockResolvedValue({ id: 'proj-1', status: projectStatus }),
      update: jest.fn().mockResolvedValue({
        id: 'proj-1',
        status: projectStatus === 'active' ? 'paused_manual' : 'active',
      }),
    },
    agentAction: { create: jest.fn().mockResolvedValue({ id: 'action-1' }) },
  };
  const prismaMock = {
    $transaction: jest
      .fn()
      .mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
  };
  const agentActionWriter = new AgentActionWriter(prismaMock as never);

  return {
    trackedUsers: {} as ChatToolServices['trackedUsers'],
    rag: {} as ChatToolServices['rag'],
    embedding: {} as ChatToolServices['embedding'],
    prisma: prismaMock as never,
    agentActionWriter,
  };
}

describe('af_pause_project tool', () => {
  it('has correct metadata', () => {
    expect(afPauseProjectTool.name).toBe('af_pause_project');
    expect(afPauseProjectTool.destructive).toBe(true);
    expect(afPauseProjectTool.confirmationRequired).toBe(true);
    expect(afPauseProjectTool.scopes).toContain('projects:write');
  });

  it('happy path: pauses active project', async () => {
    const services = makeProjectServices('active');
    const ctx = makeCtx(services);

    const result = await afPauseProjectTool.handler({}, ctx);

    expect((result as { status: string }).status).toBe('paused_manual');
    expect((result as { agentActionId: string }).agentActionId).toBeDefined();
  });

  it('throws if project not found', async () => {
    const txMock = {
      project: {
        findFirst: jest.fn().mockResolvedValue(null),
        update: jest.fn(),
      },
      agentAction: { create: jest.fn() },
    };
    const prismaMock = {
      $transaction: jest
        .fn()
        .mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
    };
    const agentActionWriter = new AgentActionWriter(prismaMock as never);
    const services: ChatToolServices = {
      trackedUsers: {} as ChatToolServices['trackedUsers'],
      rag: {} as ChatToolServices['rag'],
      embedding: {} as ChatToolServices['embedding'],
      prisma: prismaMock as never,
      agentActionWriter,
    };
    const ctx = makeCtx(services);

    await expect(afPauseProjectTool.handler({}, ctx)).rejects.toThrow('not found');
  });
});

describe('af_resume_project tool', () => {
  it('has correct metadata', () => {
    expect(afResumeProjectTool.name).toBe('af_resume_project');
    expect(afResumeProjectTool.destructive).toBe(true);
    expect(afResumeProjectTool.confirmationRequired).toBe(true);
    expect(afResumeProjectTool.scopes).toContain('projects:write');
  });

  it('happy path: resumes a paused_manual project', async () => {
    const services = makeProjectServices('paused_manual');
    const ctx = makeCtx(services);

    const result = await afResumeProjectTool.handler({}, ctx);

    expect((result as { status: string }).status).toBe('active');
  });

  it('throws if project is paused_bounce (not manually paused)', async () => {
    const txMock = {
      project: {
        findFirst: jest.fn().mockResolvedValue({ id: 'proj-1', status: 'paused_bounce' }),
        update: jest.fn(),
      },
      agentAction: { create: jest.fn() },
    };
    const prismaMock = {
      $transaction: jest
        .fn()
        .mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
    };
    const agentActionWriter = new AgentActionWriter(prismaMock as never);
    const services: ChatToolServices = {
      trackedUsers: {} as ChatToolServices['trackedUsers'],
      rag: {} as ChatToolServices['rag'],
      embedding: {} as ChatToolServices['embedding'],
      prisma: prismaMock as never,
      agentActionWriter,
    };
    const ctx = makeCtx(services);

    await expect(afResumeProjectTool.handler({}, ctx)).rejects.toThrow('paused_bounce');
  });
});
