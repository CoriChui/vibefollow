/**
 * Unit tests for af_pause_audience tool.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import type { ToolHandlerCtx } from '@ai-revenue-manager/mcp-tools';
import { afPauseAudienceTool } from '../af-pause-audience.tool.js';
import { AgentActionWriter } from '../../agent-action-writer.service.js';
import type { ChatToolServices } from '../../chat.types.js';

function makeCtx(services: Partial<ChatToolServices> = {}): ToolHandlerCtx {
  return {
    projectId: 'proj-1',
    founderId: 'founder-1',
    executorKind: 'in-process',
    idempotencyKey: 'idem-1',
    services: {
      trackedUsers: {} as ChatToolServices['trackedUsers'],
      rag: {} as ChatToolServices['rag'],
      embedding: {} as ChatToolServices['embedding'],
      prisma: {} as ChatToolServices['prisma'],
      ...services,
    },
  };
}

const AUDIENCE_ID = 'aud-uuid-1';
const VALID_PREDICATE_JSON = { lifecycleStage: { eq: 'trial' } };

function makeServices(liveCount: number): ChatToolServices {
  const txMock = {
    audience: {},
    trackedUser: {
      findMany: jest.fn().mockResolvedValue([{ id: 'user-1', email: 'user1@example.com' }]),
      updateMany: jest.fn().mockResolvedValue({ count: liveCount }),
    },
    agentAction: { create: jest.fn().mockResolvedValue({ id: 'action-1' }) },
  };
  const prismaMock = {
    $transaction: jest
      .fn()
      .mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
    audience: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        id: AUDIENCE_ID,
        predicateJson: VALID_PREDICATE_JSON,
      }),
    },
  };
  const audiencesServiceMock = {
    liveCount: jest.fn().mockResolvedValue(liveCount),
  };

  return {
    trackedUsers: {} as ChatToolServices['trackedUsers'],
    rag: {} as ChatToolServices['rag'],
    embedding: {} as ChatToolServices['embedding'],
    prisma: prismaMock as never,
    agentActionWriter: new AgentActionWriter(prismaMock as never),
    audiencesService: audiencesServiceMock as never,
  };
}

describe('af_pause_audience tool metadata', () => {
  it('has correct name and flags', () => {
    expect(afPauseAudienceTool.name).toBe('af_pause_audience');
    expect(afPauseAudienceTool.destructive).toBe(true);
    expect(afPauseAudienceTool.confirmationRequired).toBe(true);
    expect(afPauseAudienceTool.scopes).toContain('audiences:write');
  });
});

describe('af_pause_audience handler', () => {
  it('happy path: pauses users in audience and returns beforeState + afterState', async () => {
    const services = makeServices(50);
    const ctx = makeCtx(services);

    const result = await afPauseAudienceTool.handler({ audienceId: AUDIENCE_ID }, ctx);

    expect((result as { afterState: { pausedCount: number } }).afterState.pausedCount).toBe(50);
    expect((result as { beforeState: { count: number } }).beforeState.count).toBe(50);
    expect((result as { agentActionId: string }).agentActionId).toBeDefined();
  });

  it('BR-3: uses liveCount (not cachedCount) for the guard check', async () => {
    const services = makeServices(200);
    const ctx = makeCtx(services);

    await afPauseAudienceTool.handler({ audienceId: AUDIENCE_ID }, ctx);

    // audiencesService.liveCount should have been called (not cached count)
    expect(services.audiencesService!.liveCount).toHaveBeenCalledWith('proj-1', AUDIENCE_ID);
  });

  it('returns cohort_too_large when live count > 1000', async () => {
    const services = makeServices(1001);
    const ctx = makeCtx(services);

    const result = await afPauseAudienceTool.handler({ audienceId: AUDIENCE_ID }, ctx);

    expect((result as { error: { code: string } }).error.code).toBe('cohort_too_large');
  });

  it('throws if audiencesService is not wired', async () => {
    const ctx = makeCtx({
      agentActionWriter: {} as never,
      prisma: {} as never,
    });

    await expect(afPauseAudienceTool.handler({ audienceId: AUDIENCE_ID }, ctx)).rejects.toThrow(
      'audiencesService is required',
    );
  });
});
