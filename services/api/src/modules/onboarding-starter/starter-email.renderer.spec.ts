/**
 * StarterEmailRenderer unit tests.
 *
 * Scope: CTA-URL safety + composition→{html,text} delegation.
 *
 * The ComponentComposerService is fully mocked — it echoes its input so
 * we can assert the composition it receives has a rewritten CTA url.
 * PrismaService is mocked to return a project with a known homepageUrl.
 *
 * TZ=UTC enforced globally by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { StarterEmailRenderer } from './starter-email.renderer.js';
import { ComponentComposerService } from '../templates/components/mjml-composer.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { Composition } from '../templates/components/types.js';
import type { DesignTokens } from '../templates/vibe-translations.js';
import type { GeneratedSlots } from '../templates/components/component-data-generator.service.js';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const PROJECT_HOMEPAGE = 'https://acme.com';

/** Distinctly branded tokens — a terracotta primary we can assert reaches the composer. */
const BRAND_TOKENS: DesignTokens = {
  primary: '#B14F2B',
  secondary: '#3F51B5',
  accent: '#1F2937',
  neutral: '#F3F4F6',
  bg: '#FFFFFF',
  text: '#1F2937',
  font_heading: 'Inter',
  font_body: 'Inter',
  font_mono: 'ui-monospace',
  vibe: 'minimal',
  hero_hint: 'none',
  logo_url: '',
};

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** A composition whose CTA url is '#' — the failure mode we must rewrite. */
function makeCompositionWithBadCta(): Composition {
  return {
    vibe: 'minimal',
    components: [
      { id: id(1), type: 'preheader', text: 'Welcome' },
      { id: id(2), type: 'greeting', text: 'Hi there,' },
      { id: id(3), type: 'body', paragraphs: ['Welcome to the product.'] },
      { id: id(4), type: 'cta', variant: 'button', label: 'Get started', url: '#' },
      { id: id(5), type: 'signature', name: 'The team' },
      { id: id(6), type: 'footer' },
    ],
  };
}

/**
 * A composition whose CTA url is a valid absolute URL on the SAME host as
 * PROJECT_HOMEPAGE — under the root-only policy it will be rooted to the origin.
 */
function makeCompositionWithGoodCta(): Composition {
  return {
    vibe: 'minimal',
    components: [
      { id: id(1), type: 'preheader', text: 'Welcome' },
      { id: id(2), type: 'greeting', text: 'Hi there,' },
      { id: id(3), type: 'body', paragraphs: ['Welcome to the product.'] },
      {
        id: id(4),
        type: 'cta',
        variant: 'button',
        label: 'Get started',
        url: 'https://acme.com/start',
      },
      { id: id(5), type: 'signature', name: 'The team' },
      { id: id(6), type: 'footer' },
    ],
  };
}

const SUBJECT_SAMPLES: [string, string, string] = [
  'Welcome to Acme',
  'Your account is ready',
  "Let's get started",
];

// ── Mock helpers ──────────────────────────────────────────────────────────────

interface ComposerCall {
  composition: Composition;
  tokens: DesignTokens;
}

/**
 * The mock composer records every call's composition AND tokens for
 * assertion, then returns a deterministic { html, text } so the renderer
 * can return non-empty output.
 */
function makeMockComposer() {
  const calls: ComposerCall[] = [];
  const mock = {
    render: jest.fn((composition: Composition, tokens: DesignTokens) => {
      calls.push({ composition, tokens });
      return { html: '<html>mock</html>', text: 'mock' };
    }),
    getCalls: () => calls,
  };
  return mock;
}

function makeMockPrisma(homepageUrl: string | null = PROJECT_HOMEPAGE) {
  return {
    project: {
      findUnique: jest.fn().mockResolvedValue({
        id: PROJECT_ID,
        homepageUrl,
      }),
    },
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('StarterEmailRenderer', () => {
  let renderer: StarterEmailRenderer;
  let mockComposer: ReturnType<typeof makeMockComposer>;
  let mockPrisma: ReturnType<typeof makeMockPrisma>;

  beforeEach(async () => {
    mockComposer = makeMockComposer();
    mockPrisma = makeMockPrisma();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StarterEmailRenderer,
        { provide: ComponentComposerService, useValue: mockComposer },
        { provide: PrismaService, useValue: mockPrisma },
      ],
    }).compile();

    renderer = module.get<StarterEmailRenderer>(StarterEmailRenderer);
  });

  // ── renderComposition ──────────────────────────────────────────────────────

  describe('renderComposition', () => {
    it('returns non-empty html and text', async () => {
      const result = await renderer.renderComposition(
        PROJECT_ID,
        makeCompositionWithBadCta(),
        BRAND_TOKENS,
      );
      expect(result.html.length).toBeGreaterThan(0);
      expect(result.text.length).toBeGreaterThan(0);
    });

    it('passes the project brand tokens through to the composer (not grey defaults)', async () => {
      await renderer.renderComposition(PROJECT_ID, makeCompositionWithBadCta(), BRAND_TOKENS);

      expect(mockComposer.render).toHaveBeenCalledTimes(1);
      const { tokens } = mockComposer.getCalls()[0];
      expect(tokens).toEqual(BRAND_TOKENS);
      expect(tokens.primary).toBe('#B14F2B');
    });

    it('rewrites CTA url="#" to the project homepage origin root before passing to composer', async () => {
      await renderer.renderComposition(PROJECT_ID, makeCompositionWithBadCta(), BRAND_TOKENS);

      expect(mockComposer.render).toHaveBeenCalledTimes(1);
      const { composition } = mockComposer.getCalls()[0];
      const ctaComponent = composition.components.find((c) => c.type === 'cta');
      expect(ctaComponent).toBeDefined();
      // Must be the project homepage origin root, NOT '#'
      expect((ctaComponent as { url: string }).url).toBe('https://acme.com/');
    });

    it('roots a same-origin absolute CTA url to the homepage origin (path discarded)', async () => {
      await renderer.renderComposition(PROJECT_ID, makeCompositionWithGoodCta(), BRAND_TOKENS);

      const ctaComponent = mockComposer
        .getCalls()[0]
        .composition.components.find((c) => c.type === 'cta');
      // Policy: same-domain paths are also rooted — only the origin is guaranteed to resolve.
      expect((ctaComponent as { url: string }).url).toBe('https://acme.com/');
    });

    it('throws when project has no homepageUrl and CTA is broken (fail-closed, never example.com)', async () => {
      const prismaNullHomepage = makeMockPrisma(null);
      const moduleNullHomepage: TestingModule = await Test.createTestingModule({
        providers: [
          StarterEmailRenderer,
          { provide: ComponentComposerService, useValue: mockComposer },
          { provide: PrismaService, useValue: prismaNullHomepage },
        ],
      }).compile();

      const rendererNullHomepage =
        moduleNullHomepage.get<StarterEmailRenderer>(StarterEmailRenderer);
      await expect(
        rendererNullHomepage.renderComposition(
          PROJECT_ID,
          makeCompositionWithBadCta(),
          BRAND_TOKENS,
        ),
      ).rejects.toThrow('starter-email: no usable CTA url for component');
    });

    it('never ships https://example.com as a CTA url', async () => {
      await renderer.renderComposition(PROJECT_ID, makeCompositionWithBadCta(), BRAND_TOKENS);

      const { composition } = mockComposer.getCalls()[0];
      for (const c of composition.components) {
        if (c.type === 'cta') {
          expect((c as { url: string }).url).not.toContain('example.com');
          const secondaryLink = (c as { secondaryLink?: { url: string } }).secondaryLink;
          if (secondaryLink) {
            expect(secondaryLink.url).not.toContain('example.com');
          }
        }
      }
    });

    it('replaces a cross-origin CTA url with project.homepageUrl', async () => {
      function makeCompositionWithCrossOriginCta(): Composition {
        return {
          vibe: 'minimal',
          components: [
            { id: id(1), type: 'preheader', text: 'Welcome' },
            { id: id(2), type: 'greeting', text: 'Hi there,' },
            { id: id(3), type: 'body', paragraphs: ['Welcome to the product.'] },
            {
              id: id(4),
              type: 'cta',
              variant: 'button',
              label: 'Get started',
              url: 'https://competitor.example/hallucinated',
            },
            { id: id(5), type: 'signature', name: 'The team' },
            { id: id(6), type: 'footer' },
          ],
        };
      }

      await renderer.renderComposition(
        PROJECT_ID,
        makeCompositionWithCrossOriginCta(),
        BRAND_TOKENS,
      );

      const ctaComponent = mockComposer
        .getCalls()[0]
        .composition.components.find((c) => c.type === 'cta');
      // Policy: cross-origin → rooted to project homepage origin.
      expect((ctaComponent as { url: string }).url).toBe('https://acme.com/');
      expect((ctaComponent as { url: string }).url).not.toContain('competitor.example');
    });

    it('drops a broken secondary link rather than throwing', async () => {
      function makeCompositionWithBrokenSecondary(): Composition {
        return {
          vibe: 'minimal',
          components: [
            { id: id(1), type: 'preheader', text: 'Welcome' },
            { id: id(2), type: 'greeting', text: 'Hi there,' },
            { id: id(3), type: 'body', paragraphs: ['Welcome to the product.'] },
            {
              id: id(4),
              type: 'cta',
              variant: 'button',
              label: 'Get started',
              url: PROJECT_HOMEPAGE,
              secondaryLink: { label: 'Learn more', url: '#' },
            },
            { id: id(5), type: 'signature', name: 'The team' },
            { id: id(6), type: 'footer' },
          ],
        };
      }

      await renderer.renderComposition(
        PROJECT_ID,
        makeCompositionWithBrokenSecondary(),
        BRAND_TOKENS,
      );

      const ctaComponent = mockComposer
        .getCalls()[0]
        .composition.components.find((c) => c.type === 'cta');
      // Primary CTA rooted to origin (policy: always root)
      expect((ctaComponent as { url: string }).url).toBe('https://acme.com/');
      // Secondary link dropped (set to undefined), not filled with example.com
      expect((ctaComponent as { secondaryLink?: unknown }).secondaryLink).toBeUndefined();
    });
  });

  // ── renderFromSlots ────────────────────────────────────────────────────────

  describe('renderFromSlots', () => {
    const slots: GeneratedSlots = {
      subjectSamples: SUBJECT_SAMPLES,
      preheader: 'Welcome to Acme',
      title: 'Welcome aboard',
      greeting: 'Hi {{first_name}},',
      bodyParagraphs: ['Thanks for joining us.', 'Here is how to get started.'],
      ctaLabel: 'Get started',
      ctaUrl: '#',
      signatureName: 'The team',
    };

    it('returns non-empty html and text', async () => {
      const result = await renderer.renderFromSlots(PROJECT_ID, 'minimal', BRAND_TOKENS, slots);
      expect(result.html.length).toBeGreaterThan(0);
      expect(result.text.length).toBeGreaterThan(0);
    });

    it('rewrites ctaUrl="#" to the project homepage origin root', async () => {
      await renderer.renderFromSlots(PROJECT_ID, 'minimal', BRAND_TOKENS, slots);

      expect(mockComposer.render).toHaveBeenCalledTimes(1);
      const ctaComponent = mockComposer
        .getCalls()[0]
        .composition.components.find((c) => c.type === 'cta');
      // Policy: root-only — the origin is guaranteed to resolve.
      expect((ctaComponent as { url: string }).url).toBe('https://acme.com/');
    });

    it('passes the provided brand tokens through to the composer', async () => {
      await renderer.renderFromSlots(PROJECT_ID, 'minimal', BRAND_TOKENS, slots);

      const { tokens } = mockComposer.getCalls()[0];
      expect(tokens).toEqual(BRAND_TOKENS);
    });
  });
});
