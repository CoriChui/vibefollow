/**
 * Unit tests for af_create_sequence tool.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import type { ToolHandlerCtx } from '@ai-revenue-manager/mcp-tools';
import { afCreateSequenceTool } from '../af-create-sequence.tool.js';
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

const STEPS = [
  { templateId: '00000000-0000-4000-8000-000000000001', delayHours: 0 },
  { templateId: '00000000-0000-4000-8000-000000000002', delayHours: 24 },
];

function makeServices(overrides: Partial<ChatToolServices> = {}): ChatToolServices {
  const seqMock = {
    id: 'seq-uuid-1',
    name: 'Onboarding',
    status: 'draft',
    steps: STEPS.map((s, i) => ({
      position: i,
      templateId: s.templateId,
      delayHours: s.delayHours,
      variantKey: 'A',
    })),
  };

  const txMock = {
    agentAction: { create: jest.fn().mockResolvedValue({ id: 'action-1' }) },
  };
  const prismaMock = {
    $transaction: jest
      .fn()
      .mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
  };

  const sequencesServiceMock = {
    create: jest.fn().mockResolvedValue(seqMock),
  };

  return {
    trackedUsers: {} as ChatToolServices['trackedUsers'],
    rag: {} as ChatToolServices['rag'],
    embedding: {} as ChatToolServices['embedding'],
    prisma: prismaMock as never,
    agentActionWriter: new AgentActionWriter(prismaMock as never),
    sequencesService: sequencesServiceMock as never,
    ...overrides,
  };
}

describe('af_create_sequence tool metadata', () => {
  it('has correct name and flags', () => {
    expect(afCreateSequenceTool.name).toBe('af_create_sequence');
    expect(afCreateSequenceTool.destructive).toBe(true);
    expect(afCreateSequenceTool.confirmationRequired).toBe(true);
    expect(afCreateSequenceTool.scopes).toContain('sequences:write');
  });
});

describe('af_create_sequence handler', () => {
  it('happy path: creates sequence and returns sequenceId + previewSteps', async () => {
    const services = makeServices();
    const ctx = makeCtx(services);

    const result = await afCreateSequenceTool.handler({ name: 'Onboarding', steps: STEPS }, ctx);

    expect((result as { sequenceId: string }).sequenceId).toBe('seq-uuid-1');
    expect((result as { status: string }).status).toBe('draft');
    expect((result as { previewSteps: unknown[] }).previewSteps).toHaveLength(2);
    expect((result as { agentActionId: string }).agentActionId).toBeDefined();
  });

  it('passes audienceId to sequencesService.create when provided', async () => {
    const services = makeServices();
    const ctx = makeCtx(services);
    const audienceId = '00000000-0000-4000-8000-000000000099';

    await afCreateSequenceTool.handler({ name: 'Segmented Seq', audienceId, steps: STEPS }, ctx);

    expect(services.sequencesService!.create).toHaveBeenCalledWith(
      expect.objectContaining({ audienceId }),
    );
  });

  it('throws if sequencesService is not wired', async () => {
    const txMock = { agentAction: { create: jest.fn() } };
    const prismaMock = {
      $transaction: jest
        .fn()
        .mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
    };
    const ctx = makeCtx({
      agentActionWriter: new AgentActionWriter(prismaMock as never),
      prisma: prismaMock as never,
    });

    await expect(afCreateSequenceTool.handler({ name: 'Test', steps: STEPS }, ctx)).rejects.toThrow(
      'sequencesService is required',
    );
  });
});
