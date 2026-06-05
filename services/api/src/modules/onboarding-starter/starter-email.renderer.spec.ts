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

/** A composition whose CTA url is already a valid absolute URL — must not be rewritten. */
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
        url: 'https://app.acme.com/start',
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

    it('rewrites CTA url="#" to project.homepageUrl before passing to composer', async () => {
      await renderer.renderComposition(PROJECT_ID, makeCompositionWithBadCta(), BRAND_TOKENS);

      expect(mockComposer.render).toHaveBeenCalledTimes(1);
      const { composition } = mockComposer.getCalls()[0];
      const ctaComponent = composition.components.find((c) => c.type === 'cta');
      expect(ctaComponent).toBeDefined();
      // Must be the project homepage, NOT '#'
      expect((ctaComponent as { url: string }).url).toBe('https://acme.com');
    });

    it('does not rewrite a valid absolute CTA url', async () => {
      await renderer.renderComposition(PROJECT_ID, makeCompositionWithGoodCta(), BRAND_TOKENS);

      const ctaComponent = mockComposer
        .getCalls()[0]
        .composition.components.find((c) => c.type === 'cta');
      expect((ctaComponent as { url: string }).url).toBe('https://app.acme.com/start');
    });

    it('falls back to https://example.com when project has no homepageUrl and CTA is bad', async () => {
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
      await rendererNullHomepage.renderComposition(
        PROJECT_ID,
        makeCompositionWithBadCta(),
        BRAND_TOKENS,
      );

      const ctaComponent = mockComposer
        .getCalls()[0]
        .composition.components.find((c) => c.type === 'cta');
      const url = (ctaComponent as { url: string }).url;
      // Must not be '#' or empty — must be a valid absolute URL
      expect(url).toMatch(/^https?:\/\//);
      expect(url).not.toBe('#');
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

    it('rewrites ctaUrl="#" to project.homepageUrl', async () => {
      await renderer.renderFromSlots(PROJECT_ID, 'minimal', BRAND_TOKENS, slots);

      expect(mockComposer.render).toHaveBeenCalledTimes(1);
      const ctaComponent = mockComposer
        .getCalls()[0]
        .composition.components.find((c) => c.type === 'cta');
      expect((ctaComponent as { url: string }).url).toBe('https://acme.com');
    });

    it('passes the provided brand tokens through to the composer', async () => {
      await renderer.renderFromSlots(PROJECT_ID, 'minimal', BRAND_TOKENS, slots);

      const { tokens } = mockComposer.getCalls()[0];
      expect(tokens).toEqual(BRAND_TOKENS);
    });
  });
});
