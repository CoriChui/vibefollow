/**
 * Unit tests for af_save_audience tool.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import type { ToolHandlerCtx } from '@ai-revenue-manager/mcp-tools';
import { afSaveAudienceTool } from '../af-save-audience.tool.js';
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

const VALID_PREDICATE = { lifecycleStage: { eq: 'trial' } };
const PROJECT_ID = 'proj-1';

function makeServices(overrides: Partial<ChatToolServices> = {}): ChatToolServices {
  const audienceMock = { id: 'aud-1', name: 'Trial Users', cachedCount: 42, cachedAt: new Date() };
  const txMock = {
    audience: { create: jest.fn().mockResolvedValue(audienceMock) },
    agentAction: { create: jest.fn().mockResolvedValue({ id: 'action-1' }) },
  };
  const prismaMock = {
    $transaction: jest
      .fn()
      .mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
    trackedUser: { count: jest.fn().mockResolvedValue(100) },
  };
  const audiencesServiceMock = {
    list: jest.fn().mockResolvedValue([]),
    liveCount: jest.fn().mockResolvedValue(100),
    create: jest.fn().mockResolvedValue(audienceMock),
  };

  return {
    trackedUsers: {} as ChatToolServices['trackedUsers'],
    rag: {} as ChatToolServices['rag'],
    embedding: {} as ChatToolServices['embedding'],
    prisma: prismaMock as never,
    agentActionWriter: new AgentActionWriter(prismaMock as never),
    audiencesService: audiencesServiceMock as never,
    ...overrides,
  };
}

describe('af_save_audience tool metadata', () => {
  it('has correct name and flags', () => {
    expect(afSaveAudienceTool.name).toBe('af_save_audience');
    expect(afSaveAudienceTool.destructive).toBe(true);
    expect(afSaveAudienceTool.confirmationRequired).toBe(true);
    expect(afSaveAudienceTool.idempotencyRequired).toBe(true);
    expect(afSaveAudienceTool.scopes).toContain('audiences:write');
  });
});

describe('af_save_audience handler', () => {
  it('happy path: creates audience and returns audienceId + cachedCount', async () => {
    const services = makeServices();
    const ctx = makeCtx(services);

    const result = await afSaveAudienceTool.handler(
      { name: 'Trial Users', predicateJson: VALID_PREDICATE, projectId: PROJECT_ID },
      ctx,
    );

    expect((result as { audienceId: string }).audienceId).toBe('aud-1');
    expect((result as { cachedCount: number }).cachedCount).toBe(100);
    expect((result as { agentActionId: string }).agentActionId).toBeDefined();
  });

  it('returns cohort_too_large when live count > 5000', async () => {
    const services = makeServices();
    (services.prisma.trackedUser as unknown as { count: jest.Mock }).count.mockResolvedValueOnce(
      5001,
    );
    const ctx = makeCtx(services);

    const result = await afSaveAudienceTool.handler(
      { name: 'Huge Cohort', predicateJson: VALID_PREDICATE, projectId: PROJECT_ID },
      ctx,
    );

    expect((result as { error: { code: string } }).error.code).toBe('cohort_too_large');
  });

  it('returns needs_index_warning for traits-only predicate', async () => {
    const services = makeServices();
    const ctx = makeCtx(services);

    const result = await afSaveAudienceTool.handler(
      {
        name: 'Traits Only',
        predicateJson: { traits: { plan: { eq: 'pro' } } },
        projectId: PROJECT_ID,
      },
      ctx,
    );

    expect((result as { error: { code: string } }).error.code).toBe('needs_index_warning');
  });

  it('throws if audiencesService is not wired', async () => {
    const ctx = makeCtx({
      agentActionWriter: {} as never,
      prisma: { trackedUser: { count: jest.fn().mockResolvedValue(10) } } as never,
    });

    await expect(
      afSaveAudienceTool.handler(
        { name: 'Test', predicateJson: VALID_PREDICATE, projectId: PROJECT_ID },
        ctx,
      ),
    ).rejects.toThrow('audiencesService is required');
  });
});
