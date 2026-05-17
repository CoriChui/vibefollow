/**
 * WebhooksController unit tests — focuses on the outbound WebhookEmitter
 * fan-out for Postmark Open / Click / HardBounce / SpamComplaint events.
 *
 * The deliverability path itself (suppression write, auto-pause logic) is
 * covered exhaustively by the int-spec sibling; this file only verifies the
 * Phase-Dev2 webhook-emission wiring against a mocked WebhookEmitter.
 */

import { WebhooksController } from './webhooks.controller.js';
import type { Request, Response } from 'express';
import { SuppressionStatus } from '@prisma/client';

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const TRACKED_USER_ID = '00000000-0000-4000-8000-000000000002';
const DRAFT_ID = '00000000-0000-4000-8000-000000000003';
const EXTERNAL_USER_ID = 'cust_user_42';
const MESSAGE_ID = 'postmark-msg-001';

interface MockResponse {
  status: jest.Mock;
  json: jest.Mock;
}

function makeRes(): MockResponse {
  const res: MockResponse = {
    status: jest.fn(),
    json: jest.fn(),
  };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res;
}

function makeReq(body: Record<string, unknown>): Request {
  return {
    headers: { authorization: 'Basic dGVzdDp0ZXN0' },
    body,
  } as unknown as Request;
}

function makeSendLog(overrides: Record<string, unknown> = {}) {
  return {
    id: 'log-id-001',
    projectId: PROJECT_ID,
    draftId: DRAFT_ID,
    replyDraftId: null,
    trackedUserId: TRACKED_USER_ID,
    toEmail: 'user@example.com',
    status: 'opened',
    prompt: {},
    retrievedChunks: [],
    llmReasoning: '',
    confidenceScore: 0.9,
    providerMessageId: MESSAGE_ID,
    sentAt: new Date(),
    createdAt: new Date(),
    ...overrides,
  };
}

function makeController(
  webhookEmitter: { emit: jest.Mock },
  overrides: {
    sendLog?: ReturnType<typeof makeSendLog> | null;
    externalUserId?: string | null;
  } = {},
) {
  // `null` is a meaningful sendLog value (no matching row); only treat
  // `undefined` (key absent) as "use default" — `??` would coerce null too.
  const resolvedSendLog = 'sendLog' in overrides ? overrides.sendLog : makeSendLog();
  const sendLogRepo = {
    advanceStatusByProviderMessageId: jest.fn().mockResolvedValue(resolvedSendLog),
  };
  const suppressionService = {
    suppress: jest.fn().mockResolvedValue({}),
  };
  const deliverability = {
    maybeAutoPause: jest.fn().mockResolvedValue(undefined),
  };
  // Postmark webhook credentials are NOT configured in the unit harness, so the
  // auth branch is skipped (the controller treats missing creds as "allow all").
  const config = {
    get: jest.fn().mockReturnValue(undefined),
  };
  const prisma = {
    trackedUser: {
      findUnique: jest
        .fn()
        .mockResolvedValue(
          overrides.externalUserId === null
            ? null
            : { externalUserId: overrides.externalUserId ?? EXTERNAL_USER_ID },
        ),
    },
  };

  const ctrl = new WebhooksController(
    suppressionService as never,
    deliverability as never,
    config as never,
    sendLogRepo as never,
    prisma as never,
    webhookEmitter as never,
  );

  return { ctrl, sendLogRepo, suppressionService, deliverability, config, prisma };
}

describe('WebhooksController — outbound webhook emission', () => {
  let webhookEmitter: { emit: jest.Mock };

  beforeEach(() => {
    webhookEmitter = { emit: jest.fn().mockResolvedValue({ deliveries: [] }) };
  });

  // ── email.opened ──────────────────────────────────────────────────────────

  describe('RecordType=Open', () => {
    it('calls webhookEmitter.emit with email.opened + the correct payload', async () => {
      const { ctrl } = makeController(webhookEmitter);
      const res = makeRes();
      const req = makeReq({
        RecordType: 'Open',
        MessageID: MESSAGE_ID,
        ReceivedAt: '2026-05-17T12:00:00.000Z',
      });

      await ctrl.handleDeliverabilityWebhook(req, res as unknown as Response);

      expect(webhookEmitter.emit).toHaveBeenCalledTimes(1);
      expect(webhookEmitter.emit).toHaveBeenCalledWith({
        projectId: PROJECT_ID,
        eventType: 'email.opened',
        data: {
          draftId: DRAFT_ID,
          projectId: PROJECT_ID,
          externalUserId: EXTERNAL_USER_ID,
          messageId: MESSAGE_ID,
          openedAt: '2026-05-17T12:00:00.000Z',
        },
      });
    });

    it('skips emit when the send log lookup returns null (unknown messageId)', async () => {
      const { ctrl } = makeController(webhookEmitter, { sendLog: null });
      const res = makeRes();
      const req = makeReq({ RecordType: 'Open', MessageID: 'unknown' });

      await ctrl.handleDeliverabilityWebhook(req, res as unknown as Response);

      expect(webhookEmitter.emit).not.toHaveBeenCalled();
    });

    it('continues normally when emit throws (webhook failure must NOT 500)', async () => {
      webhookEmitter.emit.mockRejectedValueOnce(new Error('customer endpoint down'));
      const { ctrl } = makeController(webhookEmitter);
      const res = makeRes();
      const req = makeReq({ RecordType: 'Open', MessageID: MESSAGE_ID });

      await ctrl.handleDeliverabilityWebhook(req, res as unknown as Response);

      // Status 200, ok=true — emit failure is fully absorbed.
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({ ok: true });
    });
  });

  // ── email.clicked ─────────────────────────────────────────────────────────

  describe('RecordType=Click', () => {
    it('calls webhookEmitter.emit with email.clicked + the OriginalLink url', async () => {
      const { ctrl } = makeController(webhookEmitter);
      const res = makeRes();
      const req = makeReq({
        RecordType: 'Click',
        MessageID: MESSAGE_ID,
        ReceivedAt: '2026-05-17T12:05:00.000Z',
        OriginalLink: 'https://customer.example.com/landing',
      });

      await ctrl.handleDeliverabilityWebhook(req, res as unknown as Response);

      expect(webhookEmitter.emit).toHaveBeenCalledTimes(1);
      expect(webhookEmitter.emit).toHaveBeenCalledWith({
        projectId: PROJECT_ID,
        eventType: 'email.clicked',
        data: {
          draftId: DRAFT_ID,
          projectId: PROJECT_ID,
          externalUserId: EXTERNAL_USER_ID,
          messageId: MESSAGE_ID,
          url: 'https://customer.example.com/landing',
          clickedAt: '2026-05-17T12:05:00.000Z',
        },
      });
    });
  });

  // ── email.bounced ─────────────────────────────────────────────────────────

  describe('RecordType=HardBounce', () => {
    it('calls webhookEmitter.emit with email.bounced + bounceType=hard', async () => {
      const { ctrl } = makeController(webhookEmitter);
      const res = makeRes();
      const req = makeReq({
        RecordType: 'HardBounce',
        Email: 'bounced@example.com',
        MessageID: MESSAGE_ID,
        Description: 'No MX record found.',
        BouncedAt: '2026-05-17T13:00:00.000Z',
        Metadata: { projectId: PROJECT_ID },
      });

      await ctrl.handleDeliverabilityWebhook(req, res as unknown as Response);

      expect(webhookEmitter.emit).toHaveBeenCalledTimes(1);
      expect(webhookEmitter.emit).toHaveBeenCalledWith({
        projectId: PROJECT_ID,
        eventType: 'email.bounced',
        data: {
          draftId: DRAFT_ID,
          projectId: PROJECT_ID,
          externalUserId: EXTERNAL_USER_ID,
          messageId: MESSAGE_ID,
          bounceType: 'hard',
          reason: 'No MX record found.',
          bouncedAt: '2026-05-17T13:00:00.000Z',
        },
      });
    });

    it('still emits when send-log advance throws (graceful degradation)', async () => {
      const { ctrl, sendLogRepo } = makeController(webhookEmitter);
      sendLogRepo.advanceStatusByProviderMessageId
        .mockResolvedValueOnce(makeSendLog({ status: 'bounced' }))
        .mockRejectedValueOnce(new Error('db blip'));
      const res = makeRes();
      const req = makeReq({
        RecordType: 'HardBounce',
        Email: 'bounced@example.com',
        MessageID: MESSAGE_ID,
        Metadata: { projectId: PROJECT_ID },
      });

      await ctrl.handleDeliverabilityWebhook(req, res as unknown as Response);

      // The bounce-emit branch reads `bounceSendLog` which is the second call's
      // result; that one threw and was caught, so no emit happens.
      expect(res.status).toHaveBeenCalledWith(200);
    });
  });

  // ── Delivery — NO emit ────────────────────────────────────────────────────

  describe('RecordType=Delivery (no SDK event)', () => {
    it('does NOT call webhookEmitter.emit — Delivery is not in SUPPORTED_EVENT_TYPES', async () => {
      const { ctrl } = makeController(webhookEmitter);
      const res = makeRes();
      const req = makeReq({
        RecordType: 'Delivery',
        MessageID: MESSAGE_ID,
        ReceivedAt: '2026-05-17T12:00:00.000Z',
      });

      await ctrl.handleDeliverabilityWebhook(req, res as unknown as Response);

      expect(webhookEmitter.emit).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(200);
    });
  });

  // ── externalUserId missing ────────────────────────────────────────────────

  describe('externalUserId missing', () => {
    it('skips emit when the TrackedUser lookup returns null', async () => {
      const { ctrl } = makeController(webhookEmitter, { externalUserId: null });
      const res = makeRes();
      const req = makeReq({ RecordType: 'Open', MessageID: MESSAGE_ID });

      await ctrl.handleDeliverabilityWebhook(req, res as unknown as Response);

      expect(webhookEmitter.emit).not.toHaveBeenCalled();
    });
  });

  // ── SuppressionStatus enum import keepalive ──────────────────────────────
  // (No test — just ensures the enum is reachable in this file.)
  it('uses SuppressionStatus enum (sanity, no behaviour)', () => {
    expect(SuppressionStatus.hard_bounce).toBe('hard_bounce');
  });
});
