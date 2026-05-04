/**
 * skeletons.spec.ts — golden-snapshot tests for all 4 MJML skeletons.
 *
 * Each skeleton is compiled with the same fixture tokens and slots.
 * Snapshots are committed to __snapshots__/ and are updated only with --updateSnapshot (-u).
 *
 * Lint assertions (structural invariants that must hold regardless of snapshot freshness):
 *   - compiled HTML contains <table (Outlook-safe table layout)
 *   - compiled HTML contains MSO conditional comments
 *   - compiled HTML does NOT contain <script> or onclick=
 *   - branded-card and editorial contain prefers-color-scheme: dark
 *
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { MjmlCompilerService } from '../mjml-compiler.service.js';
import type { DesignTokens } from '../vibe-translations.js';
import type { SlotMap } from '../mjml-compiler.service.js';
import type { SkeletonName } from '../skeletons/skeleton-registry.js';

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

describe.each<SkeletonName>(['minimal', 'branded-card', 'editorial', 'plain'])(
  'skeleton %s',
  (name) => {
    let service: MjmlCompilerService;
    let html: string;
    let text: string;

    beforeAll(() => {
      service = new MjmlCompilerService();
      const result = service.compile(name, FIXTURE_SLOTS, FIXTURE_TOKENS);
      html = result.html;
      text = result.text;
    });

    it('compiles to deterministic HTML matching snapshot', () => {
      expect(html).toMatchSnapshot();
    });

    it('compiled HTML contains <table layout', () => {
      expect(html.toLowerCase()).toContain('<table');
    });

    it('compiled HTML contains MSO conditional comments', () => {
      // MJML always emits <!--[if mso]> and <!–[if !mso]> conditional comments
      expect(html).toMatch(/<!--\[if\s+(?:!?\s*mso)/i);
    });

    it('compiled HTML does NOT contain <script>', () => {
      expect(html.toLowerCase()).not.toMatch(/<script[\s>]/);
    });

    it('compiled HTML does NOT contain onclick=', () => {
      expect(html.toLowerCase()).not.toContain('onclick=');
    });

    it('compiled HTML contains CTA link', () => {
      expect(html).toContain('https://acme.example/start');
    });

    it('compiled HTML contains greeting', () => {
      expect(html).toContain('Sam');
    });

    it('compiled text is non-empty and tag-free', () => {
      expect(text.length).toBeGreaterThan(0);
      expect(text).not.toMatch(/<[^>]+>/);
    });

    if (name === 'branded-card' || name === 'editorial') {
      it('compiled HTML contains prefers-color-scheme: dark for dark-mode support', () => {
        expect(html).toContain('prefers-color-scheme: dark');
      });
    }

    if (name === 'plain') {
      it('compiled HTML does NOT contain <img (text-first skeleton)', () => {
        expect(html.toLowerCase()).not.toMatch(/<img[\s>]/);
      });
    }
  },
);
