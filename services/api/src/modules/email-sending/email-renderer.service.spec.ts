/**
 * EmailRendererService unit tests.
 *
 * Mock UnsubscribeTokenService.buildUnsubscribeUrl to isolate renderer logic.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import type { Draft, TrackedUser, Project, Setting } from '@prisma/client';
import {
  EmailRendererService,
  EmailRendererError,
  type RenderInput,
} from './email-renderer.service.js';
import { UnsubscribeTokenService } from './unsubscribe/unsubscribe-token.service.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeDraft(): Draft {
  return {
    id: 'draft-uuid-1',
    projectId: 'project-uuid-1',
    trackedUserId: 'tu-uuid-1',
    triggerRule: 'welcome',
    status: 'pending',
    subject: 'Welcome to the app',
    bodyHtml: '<p>Hello, welcome!</p>',
    bodyText: 'Hello, welcome!',
    ctaText: null,
    ctaUrl: null,
    reasoning: null,
    confidence: null,
    escalateToHuman: false,
    escalationReason: null,
    deadlineAt: null,
    sentAt: null,
    editedAt: null,
    postponedAt: null,
    skippedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    // control-plane extensions (feature 01)
    templateId: null,
    templateSlots: null,
    sequenceEnrollmentId: null,
    sequenceStepId: null,
  };
}

function makeTrackedUser(): TrackedUser {
  return {
    id: 'tu-uuid-1',
    projectId: 'project-uuid-1',
    externalUserId: 'ext-1',
    email: 'user@example.com',
    timezone: 'UTC',
    traits: {},
    lifecycleStage: 'signed_up',
    engagementScore: 50,
    manuallyDisabled: false,
    negativelyRepliedAt: null,
    planName: null,
    planInterval: null,
    planMrr: null,
    planChangedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    lastEventAt: null,
  };
}

function makeProject(): Project {
  return {
    id: 'project-uuid-1',
    founderId: 'founder-uuid-1',
    name: 'Test Project',
    timezone: 'UTC',
    status: 'active',
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function makeSetting(): Setting {
  return {
    id: 'setting-uuid-1',
    projectId: 'project-uuid-1',
    frequencyPreset: 'balanced',
    deadlineHours: 3,
    quietHoursStart: 22,
    quietHoursEnd: 8,
    autoSendEnabled: true,
    // fromAddress and smtpCredentialsEncrypted removed in migration 0013
    replyTo: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function makeInput(): RenderInput {
  return {
    draft: makeDraft(),
    trackedUser: makeTrackedUser(),
    project: makeProject(),
    setting: makeSetting(),
    hallucinationContext: {
      prompt: {},
      retrievedChunks: [],
      llmReasoning: '',
      confidenceScore: 0.9,
    },
    fromAddress: 'hello@acme.io',
  };
}

const VALID_URL = 'https://example.com/api/unsubscribe/token123';

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('EmailRendererService', () => {
  let renderer: EmailRendererService;
  let unsubscribeTokenService: { buildUnsubscribeUrl: jest.Mock };

  beforeEach(async () => {
    unsubscribeTokenService = {
      buildUnsubscribeUrl: jest.fn().mockReturnValue(VALID_URL),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EmailRendererService,
        { provide: UnsubscribeTokenService, useValue: unsubscribeTokenService },
      ],
    }).compile();

    renderer = module.get<EmailRendererService>(EmailRendererService);
  });

  // ── Case 1: RFC 8058 headers ─────────────────────────────────────────────

  describe('List-Unsubscribe headers', () => {
    it('includes List-Unsubscribe and List-Unsubscribe-Post headers with the correct URL', () => {
      const result = renderer.render(makeInput());

      expect(result.message.headers['List-Unsubscribe']).toBe(`<${VALID_URL}>`);
      expect(result.message.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    });
  });

  // ── Case 2: Footer in html and text ─────────────────────────────────────

  describe('unsubscribe footer', () => {
    it('appends unsubscribe footer to both html and text bodies containing the URL', () => {
      const result = renderer.render(makeInput());

      expect(result.message.html).toContain(VALID_URL);
      expect(result.message.html).toContain('Unsubscribe');
      expect(result.message.text).toContain(VALID_URL);
      expect(result.message.text).toContain('Unsubscribe:');
    });
  });

  // ── Case 3a: URL builder returns empty string → EmailRendererError ────────

  describe('FAIL-CLOSED: empty URL', () => {
    it('throws EmailRendererError when buildUnsubscribeUrl returns an empty string', () => {
      unsubscribeTokenService.buildUnsubscribeUrl.mockReturnValue('');

      expect(() => renderer.render(makeInput())).toThrow(EmailRendererError);
    });
  });

  // ── Case 3b: URL builder throws → EmailRendererError ─────────────────────

  describe('FAIL-CLOSED: URL builder throws', () => {
    it('throws EmailRendererError when buildUnsubscribeUrl throws', () => {
      unsubscribeTokenService.buildUnsubscribeUrl.mockImplementation(() => {
        throw new Error('HMAC secret not configured');
      });

      expect(() => renderer.render(makeInput())).toThrow(EmailRendererError);
    });
  });

  // ── Case 4: Empty fromAddress → EmailRendererError ────────────────────────

  describe('FAIL-CLOSED: empty fromAddress', () => {
    it('throws EmailRendererError when fromAddress is empty', () => {
      const input = { ...makeInput(), fromAddress: '' };
      expect(() => renderer.render(input)).toThrow(EmailRendererError);
    });
  });

  // ── Case 5: compiledHtml takes precedence over draft.bodyHtml ─────────────

  describe('compiledHtml/compiledText precedence', () => {
    it('uses compiledHtml instead of draft.bodyHtml when compiledHtml is provided', () => {
      const compiledHtml = '<p>This is the MJML-compiled HTML body</p>';
      const input = { ...makeInput(), compiledHtml };

      const result = renderer.render(input);

      // The compiled HTML should be in the output (with footer appended).
      expect(result.message.html).toContain('MJML-compiled HTML body');
      // The original draft body should NOT be in the html.
      expect(result.message.html).not.toContain('Hello, welcome!');
    });

    it('uses compiledText instead of draft.bodyText when compiledText is provided', () => {
      const compiledText = 'This is the plain-text from MJML compilation.';
      const input = { ...makeInput(), compiledText };

      const result = renderer.render(input);

      // The compiled text should be in the output (with footer appended).
      expect(result.message.text).toContain('MJML compilation');
      // The original draft body should NOT be in the text.
      expect(result.message.text).not.toContain('Hello, welcome!');
    });
  });
});
