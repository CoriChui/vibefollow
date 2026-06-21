/**
 * ComponentDataGenerator — CTA URL resolution tests.
 *
 * Scope: asserting that pickGroundTruthCtaUrl is used when resolving the CTA
 * url slot — a same-origin model URL is preserved; a cross-origin model URL
 * is replaced with homepageUrl.
 *
 * The full Anthropic API call is mocked. PrismaService is mocked to provide
 * controlled project.homepageUrl and brandProfile.capturedFromUrl values.
 *
 * TZ=UTC enforced globally by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { ComponentDataGenerator } from './component-data-generator.service.js';
import { AnthropicProvider } from '../../ai-engine/anthropic.provider.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { CostTracker } from '../../brand-profile/cost-tracker.js';
import type { BrandProfile } from '@prisma/client';
import type { DesignTokens } from '../vibe-translations.js';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const PROJECT_ID = '00000000-0000-4000-8000-000000000099';
const PROJECT_HOMEPAGE = 'https://acme.com';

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

const BASE_BRAND_PROFILE: BrandProfile = {
  id: '00000000-0000-4000-8000-000000000098',
  projectId: PROJECT_ID,
  capturedVersion: 1,
  palette: {},
  typography: {},
  voiceTokens: null,
  vibe: 'plain',
  imageHints: {},
  rawSnapshot: null,
  capturedFromUrl: 'https://acme.com',
  capturedAt: null,
  triggeredBy: 'auto',
  voiceFineTune: null,
  voiceSampleCount: null,
  voiceAnalyzedAt: null,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

/** Build a fake Anthropic message that returns a tool_use block with the given ctaUrl. */
function makeAnthropicResponse(ctaUrl: string) {
  return {
    id: 'msg_fake',
    type: 'message',
    role: 'assistant',
    content: [
      {
        type: 'tool_use',
        id: 'tu_fake',
        name: 'emit_component_slots',
        input: {
          subjectSamples: ['Subject A', 'Subject B', 'Subject C'],
          preheader: 'A preview line',
          title: 'A title',
          greeting: 'Hi {{first_name}},',
          bodyParagraphs: ['Body paragraph one.', 'Body paragraph two.'],
          ctaLabel: 'Get started',
          ctaUrl,
          signatureName: 'The team',
        },
      },
    ],
    usage: {
      input_tokens: 100,
      output_tokens: 50,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    },
    model: 'claude-haiku-4-5-20251001',
    stop_reason: 'tool_use',
    stop_sequence: null,
  };
}

function makeMockAnthropic(ctaUrl: string) {
  return {
    getClient: () => ({
      messages: {
        create: jest.fn().mockResolvedValue(makeAnthropicResponse(ctaUrl)),
      },
    }),
  };
}

function makeMockPrisma(homepageUrl: string | null = PROJECT_HOMEPAGE) {
  return {
    productFacts: {
      findUnique: jest.fn().mockResolvedValue(null),
    },
    project: {
      findUnique: jest.fn().mockResolvedValue({ homepageUrl }),
    },
  };
}

function makeCostTracker(): CostTracker {
  return new CostTracker(0.1);
}

/** The subset of the Anthropic `messages.create` arg the language/moment tests inspect. */
interface CreateCallArg {
  system: Array<{ text: string }>;
  messages: Array<{ content: string }>;
}

/** Typed create-mock + a NestJS provider that hands it to ComponentDataGenerator. */
function makeInspectableAnthropic() {
  const createMock = jest.fn().mockResolvedValue(makeAnthropicResponse('https://acme.com/'));
  return {
    createMock,
    provider: { getClient: () => ({ messages: { create: createMock } }) },
    firstCallArg: (): CreateCallArg => (createMock.mock.calls as CreateCallArg[][])[0][0],
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('ComponentDataGenerator — CTA URL resolution (pickGroundTruthCtaUrl)', () => {
  /**
   * When the model returns a URL on the same host as project.homepageUrl,
   * the policy roots it to the origin (deep links are discarded — paths 404).
   */
  it('roots a same-origin model CTA url to the homepage origin', async () => {
    const modelCtaUrl = 'https://acme.com/signup';

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ComponentDataGenerator,
        { provide: AnthropicProvider, useValue: makeMockAnthropic(modelCtaUrl) },
        { provide: PrismaService, useValue: makeMockPrisma(PROJECT_HOMEPAGE) },
      ],
    }).compile();

    const generator = module.get<ComponentDataGenerator>(ComponentDataGenerator);
    const { composition } = await generator.generate({
      brandProfile: { ...BASE_BRAND_PROFILE, capturedFromUrl: PROJECT_HOMEPAGE },
      vibe: 'minimal',
      tokens: BRAND_TOKENS,
      costTracker: makeCostTracker(),
    });

    const ctaComponent = composition.components.find((c) => c.type === 'cta');
    expect(ctaComponent).toBeDefined();
    // Policy: even a same-domain model path is rooted — only the origin is safe.
    expect((ctaComponent as { url: string }).url).toBe('https://acme.com/');
  });

  /**
   * When the model returns a URL on a DIFFERENT host, pickGroundTruthCtaUrl
   * must override it with the origin root of the first usable ground-truth URL
   * (homepageUrl). This prevents hallucinated competitor domains in CTAs.
   */
  it('replaces a cross-origin model CTA url with project homepage origin root', async () => {
    const modelCtaUrl = 'https://competitor.example/hallucinated-page';

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ComponentDataGenerator,
        { provide: AnthropicProvider, useValue: makeMockAnthropic(modelCtaUrl) },
        { provide: PrismaService, useValue: makeMockPrisma(PROJECT_HOMEPAGE) },
      ],
    }).compile();

    const generator = module.get<ComponentDataGenerator>(ComponentDataGenerator);
    const { composition } = await generator.generate({
      brandProfile: { ...BASE_BRAND_PROFILE, capturedFromUrl: PROJECT_HOMEPAGE },
      vibe: 'minimal',
      tokens: BRAND_TOKENS,
      costTracker: makeCostTracker(),
    });

    const ctaComponent = composition.components.find((c) => c.type === 'cta');
    expect(ctaComponent).toBeDefined();
    // Must be the project homepage origin root, NOT the hallucinated cross-origin url.
    expect((ctaComponent as { url: string }).url).toBe('https://acme.com/');
    expect((ctaComponent as { url: string }).url).not.toContain('competitor.example');
  });

  // ── Language enforcement + always-set moment (Phase 2 / Task 3) ─────────────

  it('puts the language instruction in systemText for a non-en language', async () => {
    const anthropic = makeInspectableAnthropic();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ComponentDataGenerator,
        { provide: AnthropicProvider, useValue: anthropic.provider },
        { provide: PrismaService, useValue: makeMockPrisma(PROJECT_HOMEPAGE) },
      ],
    }).compile();

    const generator = module.get<ComponentDataGenerator>(ComponentDataGenerator);
    await generator.generate({
      brandProfile: { ...BASE_BRAND_PROFILE, capturedFromUrl: PROJECT_HOMEPAGE },
      vibe: 'minimal',
      tokens: BRAND_TOKENS,
      costTracker: makeCostTracker(),
      language: 'ru',
    });

    const systemText = anthropic.firstCallArg().system[0].text;
    expect(systemText).toContain('in ru (BCP-47)');
    expect(systemText).toContain('Do not mix languages');
  });

  it('defaults the language instruction to en when no language is provided', async () => {
    const anthropic = makeInspectableAnthropic();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ComponentDataGenerator,
        { provide: AnthropicProvider, useValue: anthropic.provider },
        { provide: PrismaService, useValue: makeMockPrisma(PROJECT_HOMEPAGE) },
      ],
    }).compile();

    const generator = module.get<ComponentDataGenerator>(ComponentDataGenerator);
    await generator.generate({
      brandProfile: { ...BASE_BRAND_PROFILE, capturedFromUrl: PROJECT_HOMEPAGE },
      vibe: 'minimal',
      tokens: BRAND_TOKENS,
      costTracker: makeCostTracker(),
    });

    expect(anthropic.firstCallArg().system[0].text).toContain('in en (BCP-47)');
  });

  it('always applies a moment (defaults to welcome) so greeting/preheader match a purpose', async () => {
    const anthropic = makeInspectableAnthropic();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ComponentDataGenerator,
        { provide: AnthropicProvider, useValue: anthropic.provider },
        { provide: PrismaService, useValue: makeMockPrisma(PROJECT_HOMEPAGE) },
      ],
    }).compile();

    const generator = module.get<ComponentDataGenerator>(ComponentDataGenerator);
    // No moment passed — the generator must still emit welcome-framing user text.
    await generator.generate({
      brandProfile: { ...BASE_BRAND_PROFILE, capturedFromUrl: PROJECT_HOMEPAGE },
      vibe: 'minimal',
      tokens: BRAND_TOKENS,
      costTracker: makeCostTracker(),
    });

    // The welcome moment instruction mentions a brand-new signup.
    expect(anthropic.firstCallArg().messages[0].content).toContain('brand-new signup');
  });

  /**
   * When the model returns '#' and there is no homepageUrl, the service must
   * throw rather than ship a broken link. Fail-closed is the contract.
   */
  it('throws when model emits "#" and no ground-truth URL is available', async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ComponentDataGenerator,
        { provide: AnthropicProvider, useValue: makeMockAnthropic('#') },
        {
          provide: PrismaService,
          useValue: makeMockPrisma(null),
        },
      ],
    }).compile();

    const generator = module.get<ComponentDataGenerator>(ComponentDataGenerator);
    await expect(
      generator.generate({
        brandProfile: { ...BASE_BRAND_PROFILE, capturedFromUrl: null },
        vibe: 'minimal',
        tokens: BRAND_TOKENS,
        costTracker: makeCostTracker(),
      }),
    ).rejects.toThrow('component-data-generator: no usable CTA URL');
  });
});
