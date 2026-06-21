/**
 * CohortDraftGeneratorService unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * Mocks:
 *   - AnthropicProvider — returns controlled LLM output via createFn
 *   - EmbeddingAdapter — deterministic embedding vector
 *   - KnowledgeRagService — fixed chunk list
 *   - ConfigService — controlled env values
 *   - parseEnv (shared) — fixed env values
 */

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import type Anthropic from '@anthropic-ai/sdk';
import {
  CohortDraftGeneratorService,
  CohortGenerationError,
  type CohortDraftGenInput,
} from './cohort-draft-generator.service.js';
import { AnthropicProvider } from '../anthropic.provider.js';
import { EmbeddingAdapter } from '../embedding.adapter.js';
import { KnowledgeRagService } from '../../knowledge-base/index.js';

// ── Mock @ai-revenue-manager/shared parseEnv ──────────────────────────────────
// Spread the real module so that bodyTextWordCount (used by content-validator)
// resolves correctly, then override only parseEnv.
jest.mock('@ai-revenue-manager/shared', () => {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
  const actual = jest.requireActual('@ai-revenue-manager/shared');
  // eslint-disable-next-line @typescript-eslint/no-unsafe-return
  return {
    ...actual,
    parseEnv: jest.fn().mockReturnValue({
      ANTHROPIC_DRAFT_MODEL: 'claude-sonnet-4-5-20250929',
      ANTHROPIC_DRAFT_MAX_TOKENS: 1024,
      KB_RAG_TOP_K: 5,
    }),
  };
});

// ── Fixtures ──────────────────────────────────────────────────────────────────

const MOCK_EMBEDDING = Array.from({ length: 1536 }, (_, i) => i / 1536);

const MOCK_CHUNKS = [
  { chunkId: 'ck-1', sourceId: 'src-1', content: 'Product feature A', score: 0.91 },
];

function makeValidCohortJson(ctaUrl = 'https://acme.io/start') {
  const bodyText =
    '{{opener}}\n\nWe noticed you have been exploring the product. Here are the next steps to get the most out of it.';
  return {
    subject_template: 'Next steps for {{first_name}}',
    body_html_template: `<p>${bodyText}</p>`,
    body_text_template: bodyText,
    cta_text: 'Get started',
    cta_url: ctaUrl,
    reasoning: 'Cohort welcome email.',
    confidence: 0.88,
  };
}

function makeMockMessage(text: string): Anthropic.Message {
  return {
    id: 'msg-cohort-test-1',
    type: 'message',
    role: 'assistant',
    model: 'claude-sonnet-4-5-20250929',
    content: [{ type: 'text', text, citations: null }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: {
      input_tokens: 80,
      output_tokens: 150,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    },
  } as unknown as Anthropic.Message;
}

function makeCreateFn(responseJson: unknown) {
  return jest.fn().mockResolvedValue(makeMockMessage(JSON.stringify(responseJson)));
}

function makeAnthropicProviderMock(createFn: jest.Mock) {
  return {
    getClient: jest.fn().mockReturnValue({
      messages: { create: createFn },
    }),
  };
}

function makeRagMock() {
  return { queryTopK: jest.fn().mockResolvedValue(MOCK_CHUNKS) };
}

function makeEmbeddingAdapterMock() {
  return { embedOne: jest.fn().mockResolvedValue(MOCK_EMBEDDING) };
}

function makeConfigServiceMock() {
  const env: Record<string, unknown> = {
    ANTHROPIC_API_KEY: 'test-key',
    ANTHROPIC_DRAFT_MODEL: 'claude-sonnet-4-5-20250929',
    ANTHROPIC_DRAFT_MAX_TOKENS: 1024,
    KB_RAG_TOP_K: 5,
    OPENAI_API_KEY: 'test-openai-key',
    DATABASE_URL: 'postgresql://test:test@localhost:5432/test',
    JWT_SECRET: 'test-secret-that-is-at-least-32-chars!!',
    ENCRYPTION_KEY: 'a'.repeat(64),
  };
  return { get: jest.fn((key: string) => env[key]) };
}

function setTestEnvVars() {
  process.env['ANTHROPIC_API_KEY'] = 'test-key';
  process.env['OPENAI_API_KEY'] = 'test-openai-key';
  process.env['DATABASE_URL'] = 'postgresql://test:test@localhost:5432/test';
  process.env['JWT_SECRET'] = 'test-secret-that-is-at-least-32-chars!!';
  process.env['ENCRYPTION_KEY'] = 'a'.repeat(64);
  process.env['ANTHROPIC_DRAFT_MODEL'] = 'claude-sonnet-4-5-20250929';
  process.env['ANTHROPIC_DRAFT_MAX_TOKENS'] = '1024';
  process.env['KB_RAG_TOP_K'] = '5';
}

function makeBaseInput(
  overrides: Partial<CohortDraftGenInput['project']> = {},
): CohortDraftGenInput {
  return {
    projectId: 'proj-uuid-cohort',
    project: {
      name: 'Acme SaaS',
      productFactsBlob: 'Acme is a lifecycle email tool.',
      voiceInstructions: null,
      ...overrides,
    },
    triggerRule: 'welcome',
    representative: {
      createdAt: new Date('2024-05-01T00:00:00.000Z'),
      lifecycleStage: 'signed_up',
      planName: 'free',
      traitPlan: null,
      keyActionsDone: [],
      engagementScore: 0.5,
      teamSize: null,
      locale: 'en',
    },
  };
}

/**
 * Captures the user-role message content from a single `generate` call. The
 * cohort body prompt is the `content` of the user message (the cacheable
 * system prefix lives in `system` and must stay byte-stable, so the language
 * directive lives on the per-call user side).
 */
async function captureUserPrompt(input: CohortDraftGenInput): Promise<string> {
  const fn = makeCreateFn(makeValidCohortJson());
  const module: TestingModule = await Test.createTestingModule({
    providers: [
      CohortDraftGeneratorService,
      { provide: AnthropicProvider, useValue: makeAnthropicProviderMock(fn) },
      { provide: KnowledgeRagService, useValue: makeRagMock() },
      { provide: EmbeddingAdapter, useValue: makeEmbeddingAdapterMock() },
      { provide: ConfigService, useValue: makeConfigServiceMock() },
    ],
  }).compile();
  const svc = module.get(CohortDraftGeneratorService);
  await svc.generate(input);
  const [callArgs] = fn.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming];
  return callArgs.messages[0]?.content as string;
}

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('CohortDraftGeneratorService', () => {
  let service: CohortDraftGeneratorService;
  let createFn: jest.Mock;

  function buildModule(createFnOverride?: jest.Mock) {
    const fn = createFnOverride ?? createFn;
    return Test.createTestingModule({
      providers: [
        CohortDraftGeneratorService,
        { provide: AnthropicProvider, useValue: makeAnthropicProviderMock(fn) },
        { provide: KnowledgeRagService, useValue: makeRagMock() },
        { provide: EmbeddingAdapter, useValue: makeEmbeddingAdapterMock() },
        { provide: ConfigService, useValue: makeConfigServiceMock() },
      ],
    }).compile();
  }

  beforeEach(async () => {
    setTestEnvVars();
    jest.clearAllMocks();

    createFn = makeCreateFn(makeValidCohortJson());
    const module: TestingModule = await buildModule();
    service = module.get(CohortDraftGeneratorService);
  });

  // ── (a) happy path ────────────────────────────────────────────────────────

  describe('successful generation', () => {
    it('returns parsed + rawResponse + retrievedChunks', async () => {
      const result = await service.generate(makeBaseInput());

      expect(result).toHaveProperty('parsed');
      expect(result).toHaveProperty('rawResponse');
      expect(result).toHaveProperty('retrievedChunks');
      expect(result.retrievedChunks).toEqual(MOCK_CHUNKS);
    });

    it('usage block contains model + token counts', async () => {
      const result = await service.generate(makeBaseInput());

      expect(result.usage.model).toBe('claude-sonnet-4-5-20250929');
      expect(result.usage.inputTokens).toBe(80);
      expect(result.usage.outputTokens).toBe(150);
    });
  });

  // ── (b) prompt grounding — homepage URL ──────────────────────────────────

  describe('prompt grounding: homepage URL', () => {
    it('includes the normalized homepage URL in the user prompt when present', async () => {
      const fn = makeCreateFn(makeValidCohortJson());
      const module: TestingModule = await buildModule(fn);
      const svc = module.get(CohortDraftGeneratorService);

      await svc.generate(makeBaseInput({ homepageUrl: 'https://acme.io' }));

      expect(fn).toHaveBeenCalledTimes(1);
      const [callArgs] = fn.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming];
      const userContent = callArgs.messages[0]?.content as string;
      expect(userContent).toContain('https://acme.io');
    });

    it('omits the URL instruction entirely when homepageUrl is null', async () => {
      const fn = makeCreateFn(makeValidCohortJson());
      const module: TestingModule = await buildModule(fn);
      const svc = module.get(CohortDraftGeneratorService);

      await svc.generate(makeBaseInput({ homepageUrl: null }));

      const [callArgs] = fn.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming];
      const userContent = callArgs.messages[0]?.content as string;
      // The word "null" must not appear as a URL substitute
      expect(userContent).not.toContain('null');
    });

    it('omits the URL instruction when homepageUrl is blank', async () => {
      const fn = makeCreateFn(makeValidCohortJson());
      const module: TestingModule = await buildModule(fn);
      const svc = module.get(CohortDraftGeneratorService);

      await svc.generate(makeBaseInput({ homepageUrl: '  ' }));

      const [callArgs] = fn.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming];
      const userContent = callArgs.messages[0]?.content as string;
      expect(userContent).not.toContain('primary URL');
    });
  });

  // ── (b2) prompt grounding — email language (Phase 2) ─────────────────────

  describe('prompt grounding: email language', () => {
    it('includes a Russian language directive in the body prompt when language is "ru"', async () => {
      const userContent = await captureUserPrompt(makeBaseInput({ language: 'ru' }));

      expect(userContent).toContain('Write the subject and body entirely in ru (BCP-47)');
      expect(userContent).toContain('Do not mix languages');
      // Mirror the per-user path: the no-salutation rule rides along with the
      // language directive so a translated greeting doesn't duplicate {{opener}}.
      expect(userContent).toContain('Do not include a salutation');
    });

    it('emits NO language directive for the en default (byte-identical to legacy)', async () => {
      const withEn = await captureUserPrompt(makeBaseInput({ language: 'en' }));
      const withNull = await captureUserPrompt(makeBaseInput({ language: null }));
      const withUndefined = await captureUserPrompt(makeBaseInput());

      expect(withEn).not.toContain('BCP-47');
      expect(withEn).not.toContain('Write the subject and body entirely');
      // en, null, and omitted all produce the identical prompt.
      expect(withEn).toBe(withUndefined);
      expect(withNull).toBe(withUndefined);
    });

    it('ignores a garbage language value (fail-safe to no directive)', async () => {
      const garbage = await captureUserPrompt(makeBaseInput({ language: 'not-a-code' }));
      const baseline = await captureUserPrompt(makeBaseInput());

      expect(garbage).not.toContain('BCP-47');
      expect(garbage).toBe(baseline);
    });
  });

  // ── (c) persist guard — pickGroundTruthCtaUrl ────────────────────────────

  describe('cta_url ground-truth guard', () => {
    it('returns the homepage origin root when model cta_url is on a foreign host', async () => {
      // Model outputs a foreign-host URL; homepage is acme.io → rooted to https://acme.io/
      const fn = makeCreateFn(makeValidCohortJson('https://hallucinated-vendor.io/pricing'));
      const module: TestingModule = await buildModule(fn);
      const svc = module.get(CohortDraftGeneratorService);

      const result = await svc.generate(makeBaseInput({ homepageUrl: 'https://acme.io' }));

      expect(result.parsed.cta_url).toBe('https://acme.io/');
    });

    it('roots a same-origin model cta_url to the homepage origin (path discarded)', async () => {
      // Policy: even same-domain paths are discarded — model can hallucinate
      // a plausible path that 404s; domain root always resolves.
      const fn = makeCreateFn(makeValidCohortJson('https://acme.io/dashboard'));
      const module: TestingModule = await buildModule(fn);
      const svc = module.get(CohortDraftGeneratorService);

      const result = await svc.generate(makeBaseInput({ homepageUrl: 'https://acme.io' }));

      expect(result.parsed.cta_url).toBe('https://acme.io/');
    });

    it('uses the model cta_url ORIGIN ROOT as last resort when no homepage is available', async () => {
      // No ground-truth: model URL is used but its path is still discarded.
      const fn = makeCreateFn(makeValidCohortJson('https://acme.io/start'));
      const module: TestingModule = await buildModule(fn);
      const svc = module.get(CohortDraftGeneratorService);

      const result = await svc.generate(makeBaseInput({ homepageUrl: null }));

      expect(result.parsed.cta_url).toBe('https://acme.io/');
    });
  });

  // ── (d) error paths ───────────────────────────────────────────────────────

  describe('error paths', () => {
    it('throws CohortGenerationError(LLM_API_ERROR) when Anthropic call rejects', async () => {
      const fn = jest.fn().mockRejectedValue(new Error('network timeout'));
      const module: TestingModule = await buildModule(fn);
      const svc = module.get(CohortDraftGeneratorService);

      await expect(svc.generate(makeBaseInput())).rejects.toBeInstanceOf(CohortGenerationError);
      await expect(svc.generate(makeBaseInput())).rejects.toMatchObject({ code: 'LLM_API_ERROR' });
    });

    it('throws CohortGenerationError(INVALID_JSON) when response is not JSON', async () => {
      const fn = jest.fn().mockResolvedValue(makeMockMessage('not-json'));
      const module: TestingModule = await buildModule(fn);
      const svc = module.get(CohortDraftGeneratorService);

      await expect(svc.generate(makeBaseInput())).rejects.toBeInstanceOf(CohortGenerationError);
      await expect(svc.generate(makeBaseInput())).rejects.toMatchObject({ code: 'INVALID_JSON' });
    });

    it('throws CohortGenerationError(SCHEMA_MISMATCH) when required fields are missing', async () => {
      const fn = makeCreateFn({ subject_template: 'Hi' }); // missing required fields
      const module: TestingModule = await buildModule(fn);
      const svc = module.get(CohortDraftGeneratorService);

      await expect(svc.generate(makeBaseInput())).rejects.toBeInstanceOf(CohortGenerationError);
      await expect(svc.generate(makeBaseInput())).rejects.toMatchObject({
        code: 'SCHEMA_MISMATCH',
      });
    });
  });
});
