/**
 * Composer tests — assert that the four default vibe compositions
 * compile to deterministic MJML AND that the MJML compiles cleanly to
 * HTML via mjml2html (validation level "strict"). The snapshot pins the
 * MJML output, mjml2html running without errors pins the HTML output.
 *
 * If a fragment intentionally changes, run `pnpm --filter
 * @ai-revenue-manager/api test -- -u`, eyeball the diff, commit.
 */

import mjml2html from 'mjml';
import { composeMjml, type FooterData } from '../mjml-composer.service.js';
import type { Composition } from '../types.js';
import type { DesignTokens } from '../../vibe-translations.js';

const TOKENS: DesignTokens = {
  primary: '#FF5722',
  secondary: '#3F51B5',
  accent: '#1F2937',
  neutral: '#F3F4F6',
  secondary_soft: '#7E8AB7',
  text_hairline: '#D2D4D7',
  bg: '#FFFFFF',
  text: '#1F2937',
  font_heading: 'Inter',
  font_body: 'Inter',
  font_mono: 'ui-monospace',
  vibe: 'minimal',
  hero_hint: 'none',
  logo_url: '',
};

const FOOTER: FooterData = {
  brandName: 'StartClaw',
  postalAddress: '500 Main St, Anytown, USA',
  unsubscribeUrl: 'https://example.com/unsubscribe?token=abc',
};

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('composeMjml — vibe defaults', () => {
  it('editorial: composes deterministic MJML and compiles to clean HTML', () => {
    const composition: Composition = {
      vibe: 'editorial',
      components: [
        { id: id(1), type: 'preheader', text: 'Welcome to the dispatch' },
        { id: id(2), type: 'eyebrow', variant: 'label', label: 'DISPATCH' },
        { id: id(3), type: 'title', text: 'Welcome to StartClaw' },
        { id: id(4), type: 'standfirst', text: 'Hosted OpenClaw, no setup.' },
        { id: id(5), type: 'greeting', text: 'Hi {{first_name}},' },
        {
          id: id(6),
          type: 'body_with_drop_cap',
          paragraphs: [
            'Real browser actions, zero friction. Spin up a workflow in seconds.',
            'Trigger from any event. Scale across teams without ops overhead.',
          ],
        },
        {
          id: id(7),
          type: 'pull_quote',
          quote: 'Automation should feel like writing a sentence.',
          attribution: 'OpenClaw founders',
        },
        {
          id: id(8),
          type: 'cta',
          variant: 'button',
          label: 'Start automating',
          url: 'https://startclaw.com/start',
        },
        { id: id(9), type: 'signature', name: 'Maria', role: 'Founder' },
        { id: id(10), type: 'ps', text: 'Reply to this email if you get stuck.' },
        { id: id(11), type: 'footer' },
      ],
    };

    const mjml = composeMjml(composition, TOKENS, FOOTER);
    expect(mjml).toMatchSnapshot();

    const result = mjml2html(mjml, { validationLevel: 'strict', minify: false, fonts: {} });
    expect(result.errors).toEqual([]);
    expect(result.html).toContain('Welcome to StartClaw');
    expect(result.html).toContain('DISPATCH');
    expect(result.html).toContain('Start automating');
  });

  it('branded-card: composes deterministic MJML and compiles to clean HTML', () => {
    const composition: Composition = {
      vibe: 'branded-card',
      components: [
        { id: id(1), type: 'preheader', text: 'Your dashboard is ready' },
        { id: id(2), type: 'eyebrow', variant: 'brand_name', brandName: 'StartClaw' },
        { id: id(3), type: 'title', text: "Your dashboard's ready" },
        { id: id(4), type: 'greeting', text: 'Hi {{first_name}},' },
        {
          id: id(5),
          type: 'bullet_list',
          intro: 'Three things to try first:',
          items: ['Connect your data source', 'Run your first automation', 'Invite your team'],
        },
        {
          id: id(6),
          type: 'cta',
          variant: 'button',
          label: 'Open dashboard',
          url: 'https://startclaw.com/app',
          secondaryLink: { label: 'Schedule a demo', url: 'https://startclaw.com/demo' },
        },
        { id: id(7), type: 'signature', name: 'Maria' },
        { id: id(8), type: 'footer' },
      ],
    };

    const mjml = composeMjml(composition, TOKENS, FOOTER);
    expect(mjml).toMatchSnapshot();

    const result = mjml2html(mjml, { validationLevel: 'strict', minify: false, fonts: {} });
    expect(result.errors).toEqual([]);
    expect(result.html).toContain('Open dashboard');
    expect(result.html).toContain('Schedule a demo');
    expect(result.html).toContain('Connect your data source');
  });

  it('minimal: composes deterministic MJML and compiles to clean HTML', () => {
    const composition: Composition = {
      vibe: 'minimal',
      components: [
        { id: id(1), type: 'preheader', text: 'Quick check-in' },
        { id: id(2), type: 'greeting', text: 'Hi {{first_name}},' },
        {
          id: id(3),
          type: 'body',
          paragraphs: ['How was your first week with StartClaw?', 'Any blockers I can help with?'],
        },
        {
          id: id(4),
          type: 'cta',
          variant: 'button',
          label: 'Reply with feedback',
          url: 'https://startclaw.com/feedback',
        },
        { id: id(5), type: 'signature', name: 'Maria' },
        { id: id(6), type: 'footer' },
      ],
    };

    const mjml = composeMjml(composition, TOKENS, FOOTER);
    expect(mjml).toMatchSnapshot();

    const result = mjml2html(mjml, { validationLevel: 'strict', minify: false, fonts: {} });
    expect(result.errors).toEqual([]);
    expect(result.html).toContain('Reply with feedback');
  });

  it('plain: composes deterministic MJML and compiles to clean HTML; CTA renders as link', () => {
    const composition: Composition = {
      vibe: 'plain',
      components: [
        { id: id(1), type: 'preheader', text: 'A quick note' },
        { id: id(2), type: 'greeting', text: 'Hi {{first_name}},' },
        {
          id: id(3),
          type: 'body',
          paragraphs: [
            'Just wanted to share a thought from yesterday.',
            'Let me know what you think.',
          ],
        },
        {
          id: id(4),
          type: 'cta',
          variant: 'link',
          label: 'See the new docs',
          url: 'https://startclaw.com/docs',
        },
        { id: id(5), type: 'signature', name: 'Maria' },
        { id: id(6), type: 'footer' },
      ],
    };

    const mjml = composeMjml(composition, TOKENS, FOOTER);
    expect(mjml).toMatchSnapshot();

    const result = mjml2html(mjml, { validationLevel: 'strict', minify: false, fonts: {} });
    expect(result.errors).toEqual([]);
    // Plain CTA renders as text link, not button.
    expect(result.html).not.toMatch(/<a [^>]*class="[^"]*mj-button[^"]*"/i);
    expect(result.html).toContain('See the new docs');
  });
});

describe('composeMjml — robustness', () => {
  it('orders out-of-order components into canonical sequence', () => {
    const composition: Composition = {
      vibe: 'minimal',
      // Built in WRONG order; composer must self-correct before rendering.
      components: [
        { id: id(1), type: 'footer' },
        { id: id(2), type: 'signature', name: 'Maria' },
        {
          id: id(3),
          type: 'cta',
          variant: 'button',
          label: 'Click',
          url: 'https://example.com',
        },
        { id: id(4), type: 'body', paragraphs: ['Hello.'] },
        { id: id(5), type: 'greeting', text: 'Hi,' },
        { id: id(6), type: 'preheader', text: 'Test' },
      ],
    };
    const mjml = composeMjml(composition, TOKENS, FOOTER);
    // Preheader text should appear in <mj-preview>, not in the body.
    expect(mjml.match(/<mj-preview>Test<\/mj-preview>/)).not.toBeNull();
    // Greeting should appear before body in body section.
    const greetingIdx = mjml.indexOf('role-greeting');
    const bodyIdx = mjml.indexOf('role-body');
    expect(greetingIdx).toBeGreaterThan(0);
    expect(bodyIdx).toBeGreaterThan(greetingIdx);
  });

  it('escapes HTML in slot text to prevent injection', () => {
    const composition: Composition = {
      vibe: 'minimal',
      components: [
        { id: id(1), type: 'preheader', text: 'safe' },
        { id: id(2), type: 'greeting', text: '<script>alert(1)</script>' },
        { id: id(3), type: 'body', paragraphs: ['plain'] },
        {
          id: id(4),
          type: 'cta',
          variant: 'button',
          label: 'Click',
          url: 'https://example.com',
        },
        { id: id(5), type: 'signature', name: 'Maria' },
        { id: id(6), type: 'footer' },
      ],
    };
    const mjml = composeMjml(composition, TOKENS, FOOTER);
    expect(mjml).not.toContain('<script>alert(1)</script>');
    expect(mjml).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });
});
