/**
 * Unit tests for af_enroll_user_in_sequence tool.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import type { ToolHandlerCtx } from '@ai-revenue-manager/mcp-tools';
import { afEnrollUserInSequenceTool } from '../af-enroll-user-in-sequence.tool.js';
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
const USER_UUID = '00000000-0000-4000-8000-000000000001';
const FIRST_SEND_AT = new Date('2024-06-01T10:00:00.000Z');

function makeServices(
  enrollResult:
    | { result: 'enrolled'; enrollmentId: string; firstSendAt: Date }
    | { result: 'already_enrolled'; conflictingSequenceId: string },
  reEnrollResult?:
    | { result: 'enrolled'; enrollmentId: string; firstSendAt: Date }
    | { result: 'already_enrolled'; conflictingSequenceId: string },
): ChatToolServices {
  const txMock = {
    agentAction: { create: jest.fn().mockResolvedValue({ id: 'action-1' }) },
  };
  const prismaMock = {
    $transaction: jest
      .fn()
      .mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
    trackedUser: {
      findFirst: jest.fn().mockResolvedValue({ id: USER_UUID }),
    },
  };

  const sequenceEnrollmentServiceMock = {
    enroll: jest.fn().mockResolvedValue(enrollResult),
    reEnroll: jest.fn().mockResolvedValue(reEnrollResult ?? enrollResult),
  };

  return {
    trackedUsers: {} as ChatToolServices['trackedUsers'],
    rag: {} as ChatToolServices['rag'],
    embedding: {} as ChatToolServices['embedding'],
    prisma: prismaMock as never,
    agentActionWriter: new AgentActionWriter(prismaMock as never),
    sequenceEnrollmentService: sequenceEnrollmentServiceMock as never,
  };
}

describe('af_enroll_user_in_sequence tool metadata', () => {
  it('has correct name and flags', () => {
    expect(afEnrollUserInSequenceTool.name).toBe('af_enroll_user_in_sequence');
    expect(afEnrollUserInSequenceTool.destructive).toBe(true);
    expect(afEnrollUserInSequenceTool.confirmationRequired).toBe(true);
    expect(afEnrollUserInSequenceTool.scopes).toContain('sequences:write');
  });
});

describe('af_enroll_user_in_sequence handler', () => {
  it('happy path: returns enrolled with firstSendAt', async () => {
    const services = makeServices({
      result: 'enrolled',
      enrollmentId: 'enroll-1',
      firstSendAt: FIRST_SEND_AT,
    });
    const ctx = makeCtx(services);

    const result = await afEnrollUserInSequenceTool.handler(
      { sequenceId: SEQ_ID, trackedUserId: USER_UUID },
      ctx,
    );

    expect((result as { result: string }).result).toBe('enrolled');
    expect((result as { firstSendAt: string }).firstSendAt).toBe(FIRST_SEND_AT.toISOString());
  });

  it('returns already_enrolled when user is already in a sequence', async () => {
    const services = makeServices({
      result: 'already_enrolled',
      conflictingSequenceId: 'other-seq-1',
    });
    const ctx = makeCtx(services);

    const result = await afEnrollUserInSequenceTool.handler(
      { sequenceId: SEQ_ID, trackedUserId: USER_UUID },
      ctx,
    );

    expect((result as { result: string }).result).toBe('already_enrolled');
    expect((result as { conflictingSequenceId: string }).conflictingSequenceId).toBe('other-seq-1');
  });

  it('calls reEnroll when already_enrolled AND confirmReEnroll=true with token', async () => {
    const alreadyEnrolled = {
      result: 'already_enrolled' as const,
      conflictingSequenceId: 'old-seq',
    };
    const reEnrolled = {
      result: 'enrolled' as const,
      enrollmentId: 'new-enroll-1',
      firstSendAt: FIRST_SEND_AT,
    };
    const services = makeServices(alreadyEnrolled, reEnrolled);
    const ctx = makeCtx(services);

    const result = await afEnrollUserInSequenceTool.handler(
      {
        sequenceId: SEQ_ID,
        trackedUserId: USER_UUID,
        confirmReEnroll: true,
        confirmationToken: 'tok-abc123',
      },
      ctx,
    );

    expect((result as { result: string }).result).toBe('enrolled');
    expect((result as { reEnrolled: boolean }).reEnrolled).toBe(true);
    expect(services.sequenceEnrollmentService!.reEnroll).toHaveBeenCalledWith(
      expect.objectContaining({ confirmationToken: 'tok-abc123', trackedUserId: USER_UUID }),
    );
  });

  it('returns missing_user_id error when neither externalUserId nor trackedUserId provided', async () => {
    const services = makeServices({
      result: 'enrolled',
      enrollmentId: 'e-1',
      firstSendAt: FIRST_SEND_AT,
    });
    const ctx = makeCtx(services);

    const result = await afEnrollUserInSequenceTool.handler({ sequenceId: SEQ_ID }, ctx);

    expect((result as { error: { code: string } }).error.code).toBe('missing_user_id');
  });
});
