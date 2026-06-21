/**
 * EmailRendererService unit tests.
 *
 * Render flows assume the caller (SendOrchestrator) already built the
 * unsubscribe URL — the renderer no longer talks to UnsubscribeTokenService.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import type { Draft, TrackedUser, Project, Setting } from '@prisma/client';
import {
  EmailRendererService,
  EmailRendererError,
  type RenderInput,
} from './email-renderer.service.js';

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
    subjectAlt: null,
    bodyHtml: '<p>Hello, welcome!</p>',
    bodyText: 'Hello, welcome!',
    ctaText: null,
    ctaUrl: null,
    reasoning: null,
    confidence: null,
    escalateToHuman: false,
    escalationReason: null,
    escalationNotes: null,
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
    // Phase-1 cost columns (cohort plan v2)
    llmInputTokens: null,
    llmCachedInputTokens: null,
    llmCacheCreationTokens: null,
    llmOutputTokens: null,
    llmCostMicroUsd: null,
    llmModel: null,
    cohortDraftId: null,
    generationStrategy: 'per_user_sonnet',
    forceSend: false,
    lastSendFailureCode: null,
    lastSendFailureAt: null,
    prompt: null,
    retrievedChunks: null,
    openerContext: null,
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
    stageEnteredAt: null,
    suppressTriggersUntil: null,
    welcomeSuppressed: false,
  };
}

function makeProject(): Project {
  return {
    id: 'project-uuid-1',
    founderId: 'founder-uuid-1',
    name: 'Test Project',
    timezone: 'UTC',
    status: 'active',
    plan: 'trial',
    planExpiresAt: null,
    planAnniversary: null,
    firstEventReceivedAt: null,
    onboardingCompletedStep: 0,
    homepageUrl: null,
    assistantName: 'Reese',
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function makeSetting(overrides: Partial<Setting> = {}): Setting {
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
    voiceInstructions: null,
    fromLocalPart: 'hello',
    draftGenerationStrategy: 'per_user_sonnet',
    avatarData: null,
    avatarMimeType: null,
    avatarUpdatedAt: null,
    brandLogoUrl: null,
    brandTagline: null,
    brandSocials: null,
    mailingAddress: null,
    language: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

const VALID_URL = 'https://example.com/api/unsubscribe/token123';

function makeInput(overrides: Partial<RenderInput> = {}): RenderInput {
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
    unsubscribeUrl: VALID_URL,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('EmailRendererService', () => {
  let renderer: EmailRendererService;

  beforeEach(async () => {
    const mockConfig = { get: jest.fn().mockReturnValue(undefined) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [EmailRendererService, { provide: ConfigService, useValue: mockConfig }],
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

  // ── Case 2: Footer behaviour — appended only on legacy (non-compiled) path ─

  describe('unsubscribe footer', () => {
    it('appends a fallback footer when no compiled body is provided (legacy path)', () => {
      const result = renderer.render(makeInput());
      expect(result.message.html).toContain(VALID_URL);
      expect(result.message.html).toContain('Unsubscribe');
      expect(result.message.text).toContain(VALID_URL);
      expect(result.message.text).toContain('Unsubscribe:');
    });

    it('renders the brand-footer fields from Setting into the legacy footer', () => {
      const setting = makeSetting({
        brandLogoUrl: 'https://cdn.acme.com/logo.png',
        brandTagline: 'Lifecycle email on autopilot.',
        brandSocials: {
          facebook: 'https://facebook.com/acme',
          linkedin: 'https://linkedin.com/company/acme',
        },
        mailingAddress: '115 Main, Buford, GA 30518',
      });
      const result = renderer.render(makeInput({ setting }));

      // Each populated block surfaces in html.
      expect(result.message.html).toContain('<img src="https://cdn.acme.com/logo.png"');
      expect(result.message.html).toContain('Lifecycle email on autopilot.');
      expect(result.message.html).toContain('href="https://facebook.com/acme"');
      expect(result.message.html).toContain('href="https://linkedin.com/company/acme"');
      expect(result.message.html).toContain('115 Main, Buford, GA 30518');

      // Plain-text mirror has the same compliance info.
      expect(result.message.text).toContain('Lifecycle email on autopilot.');
      expect(result.message.text).toContain('Facebook: https://facebook.com/acme');
      expect(result.message.text).toContain('115 Main, Buford, GA 30518');
      expect(result.message.text).toContain(
        'Unsubscribe: https://example.com/api/unsubscribe/token123',
      );
    });

    it('falls back to brand name in the footer when no logo / no tagline are set', () => {
      const result = renderer.render(makeInput()); // makeSetting() → all footer fields null
      // Brand name appears as a text block above the recipient row.
      expect(result.message.html).toContain('This email was sent to');
      expect(result.message.html).toContain('Unsubscribe');
      // And no spurious img tag.
      expect(result.message.html).not.toContain('<img');
    });

    it('does NOT append a footer when compiledHtml is provided (composer Footer owns it)', () => {
      const compiledBody =
        '<table><tr><td class="role-footer">Brand · <a href="x">Unsubscribe</a></td></tr></table>';
      const result = renderer.render(
        makeInput({
          compiledHtml: compiledBody,
          compiledText: 'Brand · Unsubscribe: x',
        }),
      );
      // The compiled body comes through verbatim; renderer has not stapled
      // its own legacy footer onto the end.
      expect(result.message.html).toBe(compiledBody);
      expect(result.message.text).toBe('Brand · Unsubscribe: x');
      // The List-Unsubscribe header still uses the supplied URL.
      expect(result.message.headers['List-Unsubscribe']).toBe(`<${VALID_URL}>`);
    });
  });

  // ── Case 3: empty URL → EmailRendererError (FAIL-CLOSED) ─────────────────

  describe('FAIL-CLOSED: empty unsubscribeUrl', () => {
    it('throws EmailRendererError when unsubscribeUrl is empty', () => {
      expect(() => renderer.render(makeInput({ unsubscribeUrl: '' }))).toThrow(EmailRendererError);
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

  // ── Case 6: FAIL-CLOSED — missing subject ────────────────────────────────

  describe('FAIL-CLOSED: empty subject', () => {
    it('throws EmailRendererError when draft.subject is empty', () => {
      const draft = { ...makeDraft(), subject: '' };
      expect(() => renderer.render(makeInput({ draft }))).toThrow(EmailRendererError);
    });
  });

  // ── Case 7: legacy fallback — escapeHtml on bodyText ──────────────────────

  describe('legacy fallback: escapeHtml on draft.bodyText', () => {
    it('wraps and HTML-escapes draft.bodyText when draft.bodyHtml is null', () => {
      const draft = {
        ...makeDraft(),
        bodyHtml: null,
        bodyText: `Tom & Jerry's <script>alert("x")</script>`,
      };
      const result = renderer.render(makeInput({ draft }));

      expect(result.message.html).toContain('Tom &amp; Jerry&#39;s');
      expect(result.message.html).toContain('&lt;script&gt;');
      expect(result.message.html).toContain('&quot;x&quot;');
      // Raw script tag must NOT survive escaping.
      expect(result.message.html).not.toContain('<script>');
    });

    it('handles a null bodyText by emitting an empty wrapped paragraph', () => {
      const draft = { ...makeDraft(), bodyHtml: null, bodyText: null };
      const result = renderer.render(makeInput({ draft }));

      expect(result.message.html).toContain('<p></p>');
    });
  });

  // ── Case 8: legacy fallback — stripHtml on bodyHtml ───────────────────────

  describe('legacy fallback: stripHtml on draft.bodyHtml', () => {
    it('strips tags and unescapes entities when draft.bodyText is null', () => {
      const draft = {
        ...makeDraft(),
        bodyText: null,
        bodyHtml: `<p>Hello &amp; welcome to &lt;Acme&gt; &quot;HQ&quot; &#39;test&#39;</p>`,
      };
      const result = renderer.render(makeInput({ draft }));

      // Tags removed, entities decoded, whitespace collapsed.
      expect(result.message.text).toContain(`Hello & welcome to <Acme> "HQ" 'test'`);
      expect(result.message.text).not.toContain('<p>');
      expect(result.message.text).not.toContain('&amp;');
    });

    it('returns an empty string when bodyHtml is also null', () => {
      const draft = { ...makeDraft(), bodyHtml: null, bodyText: null };
      const result = renderer.render(makeInput({ draft }));
      // stripHtml('') → '', then a legacy text footer is appended.
      expect(result.message.text.trim().startsWith('--')).toBe(true);
    });
  });
});
