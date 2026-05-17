/**
 * UnsubscribeController unit tests — focused on the outbound WebhookEmitter
 * fan-out for `email.unsubscribed`.
 *
 * Token verification, idempotency, RFC-8058 body handling, and the
 * suppression write are covered by the int-spec sibling. This spec wires the
 * controller directly with mocks for fast, narrow assertions on the
 * Phase-Dev2 webhook emission contract.
 */

import { UnsubscribeController } from './unsubscribe.controller.js';
import type { UnsubscribeTokenService } from './unsubscribe-token.service.js';

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const EMAIL = 'user@example.com';
const EXTERNAL_USER_ID = 'cust_user_42';

function makeClaims() {
  return {
    projectId: PROJECT_ID,
    email: EMAIL,
    draftId: '00000000-0000-4000-8000-000000000099',
    iat: Date.UTC(2026, 4, 17),
  };
}

interface Deps {
  tokenService: { verify: jest.Mock };
  suppressionService: { suppress: jest.Mock };
  prisma: { trackedUser: { findFirst: jest.Mock } };
  webhookEmitter: { emit: jest.Mock };
}

function makeController(overrides: { externalUserId?: string | null } = {}): {
  ctrl: UnsubscribeController;
  deps: Deps;
} {
  const tokenService = { verify: jest.fn().mockReturnValue(makeClaims()) };
  const suppressionService = { suppress: jest.fn().mockResolvedValue({}) };
  const prisma = {
    trackedUser: {
      findFirst: jest
        .fn()
        .mockResolvedValue(
          overrides.externalUserId === null
            ? null
            : { externalUserId: overrides.externalUserId ?? EXTERNAL_USER_ID },
        ),
    },
  };
  const webhookEmitter = { emit: jest.fn().mockResolvedValue({ deliveries: [] }) };

  const ctrl = new UnsubscribeController(
    tokenService as unknown as UnsubscribeTokenService,
    suppressionService as never,
    prisma as never,
    webhookEmitter as never,
  );

  return { ctrl, deps: { tokenService, suppressionService, prisma, webhookEmitter } };
}

describe('UnsubscribeController — outbound webhook emission', () => {
  it('calls webhookEmitter.emit with email.unsubscribed + source=one_click', async () => {
    const { ctrl, deps } = makeController();

    await ctrl.handleOneClickUnsubscribe('valid.token');

    expect(deps.webhookEmitter.emit).toHaveBeenCalledTimes(1);
    expect(deps.webhookEmitter.emit).toHaveBeenCalledWith({
      projectId: PROJECT_ID,
      eventType: 'email.unsubscribed',
      data: {
        projectId: PROJECT_ID,
        externalUserId: EXTERNAL_USER_ID,
        email: EMAIL,
        source: 'one_click',
        // unsubscribedAt is a runtime ISO string — match shape, not value.
        unsubscribedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/) as never,
      },
    });
  });

  it('still suppresses but skips emit when no TrackedUser matches', async () => {
    const { ctrl, deps } = makeController({ externalUserId: null });

    const result = await ctrl.handleOneClickUnsubscribe('valid.token');

    expect(deps.suppressionService.suppress).toHaveBeenCalledTimes(1);
    expect(deps.webhookEmitter.emit).not.toHaveBeenCalled();
    expect(result).toEqual({ ok: true, suppressed: true, email: EMAIL });
  });

  it('returns 200 even when webhookEmitter.emit throws', async () => {
    const { ctrl, deps } = makeController();
    deps.webhookEmitter.emit.mockRejectedValueOnce(new Error('endpoint down'));

    // Should NOT throw — the controller absorbs emit failures so that a
    // customer's broken webhook URL can never block the RFC 8058 path.
    const result = await ctrl.handleOneClickUnsubscribe('valid.token');

    expect(result).toEqual({ ok: true, suppressed: true, email: EMAIL });
    expect(deps.suppressionService.suppress).toHaveBeenCalledTimes(1);
  });

  it('emits with externalUserId from the TrackedUser lookup', async () => {
    const { ctrl, deps } = makeController({ externalUserId: 'another-id' });

    await ctrl.handleOneClickUnsubscribe('valid.token');

    expect(deps.webhookEmitter.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'email.unsubscribed',
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({ externalUserId: 'another-id' }),
      }),
    );
  });
});
