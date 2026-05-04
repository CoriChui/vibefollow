/**
 * Unit tests for af_pause_sequence tool.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import type { ToolHandlerCtx } from '@ai-revenue-manager/mcp-tools';
import { afPauseSequenceTool } from '../af-pause-sequence.tool.js';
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

const SEQ_ID = 'seq-uuid-1';

function makeServices(): ChatToolServices {
  const txMock = {
    agentAction: { create: jest.fn().mockResolvedValue({ id: 'action-1' }) },
  };
  const prismaMock = {
    $transaction: jest
      .fn()
      .mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
  };

  const sequencesServiceMock = {
    pause: jest.fn().mockResolvedValue(undefined),
  };

  return {
    trackedUsers: {} as ChatToolServices['trackedUsers'],
    rag: {} as ChatToolServices['rag'],
    embedding: {} as ChatToolServices['embedding'],
    prisma: prismaMock as never,
    agentActionWriter: new AgentActionWriter(prismaMock as never),
    sequencesService: sequencesServiceMock as never,
  };
}

describe('af_pause_sequence tool metadata', () => {
  it('has correct name and flags', () => {
    expect(afPauseSequenceTool.name).toBe('af_pause_sequence');
    expect(afPauseSequenceTool.destructive).toBe(true);
    expect(afPauseSequenceTool.confirmationRequired).toBe(true);
    expect(afPauseSequenceTool.scopes).toContain('sequences:write');
  });
});

describe('af_pause_sequence handler', () => {
  it('pauses the sequence and returns status=paused', async () => {
    const services = makeServices();
    const ctx = makeCtx(services);

    const result = await afPauseSequenceTool.handler({ sequenceId: SEQ_ID }, ctx);

    expect((result as { status: string }).status).toBe('paused');
    expect((result as { sequenceId: string }).sequenceId).toBe(SEQ_ID);
    expect((result as { agentActionId: string }).agentActionId).toBeDefined();
    expect(services.sequencesService!.pause).toHaveBeenCalledWith('proj-1', 'founder-1', SEQ_ID);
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

    await expect(afPauseSequenceTool.handler({ sequenceId: SEQ_ID }, ctx)).rejects.toThrow(
      'sequencesService is required',
    );
  });
});
