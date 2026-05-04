/**
 * Unit tests for af_resume_sequence tool.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import type { ToolHandlerCtx } from '@ai-revenue-manager/mcp-tools';
import { afResumeSequenceTool } from '../af-resume-sequence.tool.js';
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
    resume: jest.fn().mockResolvedValue(undefined),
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

describe('af_resume_sequence tool metadata', () => {
  it('has correct name and flags', () => {
    expect(afResumeSequenceTool.name).toBe('af_resume_sequence');
    expect(afResumeSequenceTool.destructive).toBe(true);
    expect(afResumeSequenceTool.confirmationRequired).toBe(true);
    expect(afResumeSequenceTool.scopes).toContain('sequences:write');
  });
});

describe('af_resume_sequence handler', () => {
  it('resumes the sequence and returns status=active', async () => {
    const services = makeServices();
    const ctx = makeCtx(services);

    const result = await afResumeSequenceTool.handler({ sequenceId: SEQ_ID }, ctx);

    expect((result as { status: string }).status).toBe('active');
    expect((result as { sequenceId: string }).sequenceId).toBe(SEQ_ID);
    expect((result as { agentActionId: string }).agentActionId).toBeDefined();
    expect(services.sequencesService!.resume).toHaveBeenCalledWith('proj-1', 'founder-1', SEQ_ID);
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

    await expect(afResumeSequenceTool.handler({ sequenceId: SEQ_ID }, ctx)).rejects.toThrow(
      'sequencesService is required',
    );
  });
});
