/**
 * InboundWebhookController unit tests — focused on the outbound
 * WebhookEmitter fan-out for `email.replied`.
 *
 * Authentication, payload validation, and persistence are covered by the
 * int-spec sibling. This spec wires the controller directly with mocks for
 * fast assertions on the Phase-Dev2 emission contract and the
 * tone-classification ordering.
 */

import { InboundWebhookController } from './inbound-webhook.controller.js';
import type { Request, Response } from 'express';
import type { ReplyService } from './reply.service.js';

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const TRACKED_USER_ID = '00000000-0000-4000-8000-000000000002';
const DRAFT_ID = '00000000-0000-4000-8000-000000000003';
const REPLY_ID = '00000000-0000-4000-8000-000000000004';
const EXTERNAL_USER_ID = 'cust_user_42';
const MESSAGE_ID = 'postmark-outbound-msg-001';

interface MockResponse {
  status: jest.Mock;
  json: jest.Mock;
}

function makeRes(): MockResponse {
  const res: MockResponse = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res;
}

function makeReq(): Request {
  return {
    headers: { authorization: 'Basic dGVzdDp0ZXN0' },
    body: {
      MessageID: 'inbound-msg-001',
      From: 'user@example.com',
      FromFull: { Email: 'user@example.com', Name: 'Test User' },
      Subject: 'Re: Welcome',
      TextBody: 'Thanks for the email!',
      HtmlBody: '<p>Thanks!</p>',
      Headers: [{ Name: 'In-Reply-To', Value: `<${MESSAGE_ID}>` }],
    },
  } as unknown as Request;
}

function makeReplyRow(overrides: { tone?: string | null; intent?: string | null } = {}) {
  return {
    projectId: PROJECT_ID,
    draftId: DRAFT_ID,
    bodyText: 'Thanks for the email!',
    // `null` is a meaningful value (analyser failed → tone stays null), so we
    // can't use `??` here — only treat `undefined` (key absent) as "use default".
    tone: 'tone' in overrides ? overrides.tone : 'positive',
    intent: 'intent' in overrides ? overrides.intent : null,
    receivedAt: new Date('2026-05-17T14:00:00.000Z'),
    trackedUser: { externalUserId: EXTERNAL_USER_ID },
    draft: { emailSendLog: { providerMessageId: MESSAGE_ID } },
  };
}

interface Deps {
  replyService: { persistReply: jest.Mock };
  config: { get: jest.Mock };
  replyCopilotAnalyser: { analyse: jest.Mock };
  prisma: { reply: { findUnique: jest.Mock } };
  webhookEmitter: { emit: jest.Mock };
}

function makeController(
  overrides: {
    persistResult?: Awaited<ReturnType<ReplyService['persistReply']>>;
    replyRow?: ReturnType<typeof makeReplyRow> | null;
  } = {},
): { ctrl: InboundWebhookController; deps: Deps } {
  const replyService = {
    persistReply: jest.fn().mockResolvedValue(
      overrides.persistResult ?? {
        skipped: false,
        replyId: REPLY_ID,
        draftId: DRAFT_ID,
      },
    ),
  };
  // Auth disabled (controller treats missing inbound creds as "allow all").
  const config = { get: jest.fn().mockReturnValue(undefined) };
  const replyCopilotAnalyser = { analyse: jest.fn().mockResolvedValue(undefined) };
  const prisma = {
    reply: {
      findUnique: jest
        .fn()
        .mockResolvedValue(
          overrides.replyRow === null ? null : (overrides.replyRow ?? makeReplyRow()),
        ),
    },
  };
  const webhookEmitter = { emit: jest.fn().mockResolvedValue({ deliveries: [] }) };

  const ctrl = new InboundWebhookController(
    replyService as never,
    config as never,
    replyCopilotAnalyser as never,
    prisma as never,
    webhookEmitter as never,
  );

  return { ctrl, deps: { replyService, config, replyCopilotAnalyser, prisma, webhookEmitter } };
}

// Reference the unused vars so eslint doesn't bark on unused destructuring.
void TRACKED_USER_ID;

describe('InboundWebhookController — outbound webhook emission', () => {
  it('emits email.replied with positive tone after persistence + analysis', async () => {
    const { ctrl, deps } = makeController();
    const res = makeRes();

    await ctrl.handleInboundWebhook(makeReq(), res as unknown as Response);

    expect(deps.replyService.persistReply).toHaveBeenCalledTimes(1);
    expect(deps.replyCopilotAnalyser.analyse).toHaveBeenCalledWith(REPLY_ID);
    expect(deps.webhookEmitter.emit).toHaveBeenCalledTimes(1);
    expect(deps.webhookEmitter.emit).toHaveBeenCalledWith({
      projectId: PROJECT_ID,
      eventType: 'email.replied',
      data: {
        draftId: DRAFT_ID,
        projectId: PROJECT_ID,
        externalUserId: EXTERNAL_USER_ID,
        messageId: MESSAGE_ID,
        replyBody: 'Thanks for the email!',
        tone: 'positive',
        receivedAt: '2026-05-17T14:00:00.000Z',
      },
    });
  });

  it('analyses BEFORE emitting (tone classification is synchronous in the controller path)', async () => {
    const { ctrl, deps } = makeController();
    const callOrder: string[] = [];
    deps.replyCopilotAnalyser.analyse.mockImplementationOnce(() => {
      callOrder.push('analyse');
      return Promise.resolve();
    });
    deps.webhookEmitter.emit.mockImplementationOnce(() => {
      callOrder.push('emit');
      return Promise.resolve({ deliveries: [] });
    });

    await ctrl.handleInboundWebhook(makeReq(), makeRes() as unknown as Response);

    expect(callOrder).toEqual(['analyse', 'emit']);
  });

  it('overrides tone to unsubscribe_request when intent=unsubscribe_intent', async () => {
    const { ctrl, deps } = makeController({
      replyRow: makeReplyRow({ tone: 'negative', intent: 'unsubscribe_intent' }),
    });

    await ctrl.handleInboundWebhook(makeReq(), makeRes() as unknown as Response);

    expect(deps.webhookEmitter.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'email.replied',
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({ tone: 'unsubscribe_request' }),
      }),
    );
  });

  it('defaults tone to neutral when analyser did not set one (state=failed path)', async () => {
    const { ctrl, deps } = makeController({
      replyRow: makeReplyRow({ tone: null, intent: null }),
    });

    await ctrl.handleInboundWebhook(makeReq(), makeRes() as unknown as Response);

    expect(deps.webhookEmitter.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'email.replied',
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({ tone: 'neutral' }),
      }),
    );
  });

  it('does NOT emit when persistReply skipped (no_project_match)', async () => {
    const { ctrl, deps } = makeController({
      persistResult: { skipped: true, reason: 'no_project_match' as const },
    });

    await ctrl.handleInboundWebhook(makeReq(), makeRes() as unknown as Response);

    expect(deps.replyCopilotAnalyser.analyse).not.toHaveBeenCalled();
    expect(deps.webhookEmitter.emit).not.toHaveBeenCalled();
  });

  it('returns 200 even when webhookEmitter.emit throws (does NOT 500)', async () => {
    const { ctrl, deps } = makeController();
    deps.webhookEmitter.emit.mockRejectedValueOnce(new Error('endpoint down'));
    const res = makeRes();

    await ctrl.handleInboundWebhook(makeReq(), res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ ok: true, skipped: false }));
  });

  it('skips emit when the Reply row has no draftId (orphaned thread)', async () => {
    const reply = makeReplyRow();
    const { ctrl, deps } = makeController({
      replyRow: { ...reply, draftId: null } as never,
    });

    await ctrl.handleInboundWebhook(makeReq(), makeRes() as unknown as Response);

    expect(deps.webhookEmitter.emit).not.toHaveBeenCalled();
  });
});
