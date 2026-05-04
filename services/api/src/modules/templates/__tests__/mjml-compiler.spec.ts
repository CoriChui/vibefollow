/**
 * mjml-compiler.spec.ts — unit tests for MjmlCompilerService.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { MjmlCompilerService } from '../mjml-compiler.service.js';
import { TemplateCompileError } from '../template-compile-error.js';
import type { DesignTokens } from '../vibe-translations.js';
import type { SlotMap } from '../mjml-compiler.service.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const FIXTURE_TOKENS: DesignTokens = {
  primary: '#F7630C',
  secondary: '#FFA64D',
  accent: '#222222',
  neutral: '#666666',
  bg: '#FFFFFF',
  text: '#1F2937',
  font_heading: 'Inter, ui-sans-serif, system-ui',
  font_body: 'Inter, ui-sans-serif, system-ui',
  font_mono: 'ui-monospace, Menlo, monospace',
  vibe: 'branded_card',
  hero_hint: 'photo',
  logo_url: 'https://example.com/logo.png',
};

const FIXTURE_SLOTS: SlotMap = {
  subject: 'Welcome to Acme',
  preheader: 'A short preview line for the inbox',
  greeting: 'Sam',
  body_paragraphs: ['First paragraph.', 'Second paragraph with more text.'],
  cta_text: 'Get started',
  cta_url: 'https://acme.example/start',
  signature: 'The Acme team',
  logo_url: 'https://example.com/logo.png',
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('MjmlCompilerService', () => {
  let service: MjmlCompilerService;

  beforeEach(() => {
    service = new MjmlCompilerService();
  });

  describe('missing skeleton', () => {
    it('throws TemplateCompileError with code skeleton_not_found', () => {
      expect(() =>
        service.compile('unknown-skeleton' as never, FIXTURE_SLOTS, FIXTURE_TOKENS),
      ).toThrow(TemplateCompileError);

      try {
        service.compile('unknown-skeleton' as never, FIXTURE_SLOTS, FIXTURE_TOKENS);
      } catch (err) {
        expect(err).toBeInstanceOf(TemplateCompileError);
        expect((err as TemplateCompileError).code).toBe('skeleton_not_found');
        expect((err as TemplateCompileError).detail).toMatchObject({
          skeletonName: 'unknown-skeleton',
        });
      }
    });
  });

  describe('happy path', () => {
    it.each(['minimal', 'branded-card', 'editorial', 'plain'] as const)(
      'skeleton %s returns { html, text } with non-empty values',
      (name) => {
        const result = service.compile(name, FIXTURE_SLOTS, FIXTURE_TOKENS);

        expect(result.html).toBeTruthy();
        expect(result.text).toBeTruthy();
        expect(typeof result.html).toBe('string');
        expect(typeof result.text).toBe('string');
      },
    );

    it('text output does not contain HTML tags', () => {
      const { text } = service.compile('minimal', FIXTURE_SLOTS, FIXTURE_TOKENS);
      expect(text).not.toMatch(/<[^>]+>/);
    });

    it('html output contains greeting', () => {
      const { html } = service.compile('minimal', FIXTURE_SLOTS, FIXTURE_TOKENS);
      expect(html).toContain('Sam');
    });

    it('html output contains CTA text', () => {
      const { html } = service.compile('minimal', FIXTURE_SLOTS, FIXTURE_TOKENS);
      expect(html).toContain('Get started');
    });

    it('html output contains CTA URL', () => {
      const { html } = service.compile('minimal', FIXTURE_SLOTS, FIXTURE_TOKENS);
      expect(html).toContain('https://acme.example/start');
    });
  });

  describe('slot injection safety', () => {
    it('HTML-escapes slot values to prevent injection', () => {
      const maliciousSlots: SlotMap = {
        ...FIXTURE_SLOTS,
        greeting: '<script>alert("xss")</script>',
      };
      const { html } = service.compile('plain', maliciousSlots, FIXTURE_TOKENS);
      expect(html).not.toContain('<script>');
      expect(html).toContain('&lt;script&gt;');
    });
  });

  describe('empty / missing slots', () => {
    it('compiles with minimal slots — no crash', () => {
      const minimalSlots: SlotMap = {
        subject: 'Hello',
        greeting: 'there',
        cta_text: 'Click',
        cta_url: 'https://example.com',
        signature: 'Team',
      };
      expect(() => service.compile('plain', minimalSlots, FIXTURE_TOKENS)).not.toThrow();
    });
  });

  describe('compile is synchronous (no promises)', () => {
    it('result is not a Promise', () => {
      const result = service.compile('plain', FIXTURE_SLOTS, FIXTURE_TOKENS);
      expect(result).not.toBeInstanceOf(Promise);
    });
  });
});
