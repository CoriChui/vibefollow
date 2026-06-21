/**
 * Unit tests for ClaudeDraftService.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import type Anthropic from '@anthropic-ai/sdk';
import { ClaudeDraftService, type DraftGenInput } from './claude-draft.service.js';
import { AnthropicProvider } from './anthropic.provider.js';
import { EmbeddingAdapter } from './embedding.adapter.js';
import { KnowledgeRagService } from '../knowledge-base/index.js';
import { DraftGenerationError } from './claude-draft.errors.js';
import { SYSTEM_INSTRUCTION } from './prompts/system-prompt.js';
import { buildPromptCachePrefix } from '../knowledge-base/prompt-cache-prefix.js';

// ── Helpers ───────────────────────────────────────────────────────────────────

/** A valid LlmDraftOutput payload that passes Zod validation */
function makeValidDraftJson() {
  const bodyText =
    'Hey there, just checking in. We noticed you signed up recently. Let us know if you have any questions — we are happy to help you get the most out of the product.';
  return {
    subject: 'Quick check-in from the team',
    body_html: `<p>${bodyText}</p>`,
    body_text: bodyText,
    cta_text: 'Get started',
    cta_url: 'https://example.com/dashboard',
    reasoning: 'User is in onboarding; a welcome nudge is appropriate.',
    confidence: 0.85,
    escalate_to_human: false,
    escalation_reason: null,
  };
}

const MOCK_EMBEDDING = Array.from({ length: 1536 }, (_, i) => i / 1536);

const MOCK_CHUNKS = [
  { chunkId: 'chunk-1', sourceId: 'src-1', content: 'Feature A description', score: 0.92 },
  { chunkId: 'chunk-2', sourceId: 'src-2', content: 'Feature B description', score: 0.87 },
];

const SAMPLE_INPUT: DraftGenInput = {
  projectId: 'proj-uuid-1',
  project: {
    name: 'Acme SaaS',
    productFactsBlob: 'Acme SaaS is a lifecycle email automation tool.',
  },
  trackedUser: {
    lifecycle: 'onboarding',
    trait_summary: 'Software engineer, signed up via Google',
    key_actions_done: 1,
    days_since_signup: 3,
  },
  triggerRule: 'welcome',
};

// ── Mock factories ────────────────────────────────────────────────────────────

function makeMockMessage(text: string): Anthropic.Message {
  return {
    id: 'msg-test-1',
    type: 'message',
    role: 'assistant',
    model: 'claude-sonnet-4-5-20250929',
    content: [{ type: 'text', text, citations: null }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: {
      input_tokens: 100,
      output_tokens: 200,
      cache_creation_input_tokens: null,
      cache_read_input_tokens: null,
    },
  } as unknown as Anthropic.Message;
}

function makeMockCreate(responseJson: unknown) {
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
  return {
    queryTopK: jest.fn().mockResolvedValue(MOCK_CHUNKS),
  };
}

function makeEmbeddingAdapterMock() {
  return {
    embedOne: jest.fn().mockResolvedValue(MOCK_EMBEDDING),
  };
}

function makeConfigServiceMock() {
  const env: Record<string, unknown> = {
    ANTHROPIC_API_KEY: 'test-key',
    ANTHROPIC_DRAFT_MODEL: 'claude-sonnet-4-5-20250929',
    ANTHROPIC_DRAFT_MAX_TOKENS: 1024,
    KB_RAG_TOP_K: 5,
    OPENAI_API_KEY: 'test-openai-key',
    EMBEDDING_MODEL: 'text-embedding-ada-002',
    DATABASE_URL: 'postgresql://test:test@localhost:5432/test',
    JWT_SECRET: 'test-secret-that-is-at-least-32-chars!!',
    ENCRYPTION_KEY: 'a'.repeat(64),
  };
  return {
    get: jest.fn((key: string) => env[key]),
  };
}

// Set env vars for parseEnv inside the service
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

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('ClaudeDraftService', () => {
  let service: ClaudeDraftService;
  let anthropicProviderMock: ReturnType<typeof makeAnthropicProviderMock>;
  let ragMock: ReturnType<typeof makeRagMock>;
  let embeddingAdapterMock: ReturnType<typeof makeEmbeddingAdapterMock>;
  let createFn: jest.Mock;

  beforeEach(async () => {
    setTestEnvVars();
    jest.clearAllMocks();

    createFn = makeMockCreate(makeValidDraftJson());
    anthropicProviderMock = makeAnthropicProviderMock(createFn);
    ragMock = makeRagMock();
    embeddingAdapterMock = makeEmbeddingAdapterMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ClaudeDraftService,
        { provide: AnthropicProvider, useValue: anthropicProviderMock },
        { provide: KnowledgeRagService, useValue: ragMock },
        { provide: EmbeddingAdapter, useValue: embeddingAdapterMock },
        { provide: ConfigService, useValue: makeConfigServiceMock() },
      ],
    }).compile();

    service = module.get<ClaudeDraftService>(ClaudeDraftService);
  });

  // ── (a) system block uses cache_control ephemeral ─────────────────────────

  describe('prompt caching', () => {
    it('(a) passes cache_control: { type: "ephemeral", ttl: "1h" } on the system block', async () => {
      // 1h TTL chosen so the cohort tick fan-out (25–500 generations within an
      // hour, all sharing the same system + KB prefix) gets cache reads at 0.1×
      // input rate instead of full price. See cost-calculator.ts.
      await service.generateDraft(SAMPLE_INPUT);

      expect(createFn).toHaveBeenCalledTimes(1);
      const [callArgs] = createFn.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming];
      const systemBlocks = callArgs.system as Anthropic.TextBlockParam[];
      expect(systemBlocks).toHaveLength(1);
      expect(systemBlocks[0]?.cache_control).toEqual({ type: 'ephemeral', ttl: '1h' });
    });

    it('(b) cacheable prefix is produced via buildPromptCachePrefix and contains SYSTEM_INSTRUCTION', async () => {
      await service.generateDraft(SAMPLE_INPUT);

      const [callArgs] = createFn.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming];
      const systemBlocks = callArgs.system as Anthropic.TextBlockParam[];
      const prefixText = systemBlocks[0]?.text ?? '';

      // Must contain the system instruction verbatim
      expect(prefixText).toContain(SYSTEM_INSTRUCTION);

      // Phase-1 reality: RAG chunks are kept in the cached prefix so the
      // system block crosses Anthropic's 2048-token cache-eligible minimum.
      // Phase 2 (cohort) will restructure the prefix for cross-user stability.
      // For now, the prefix is the system instruction + project facts + RAG.
      const sortedChunks = [...MOCK_CHUNKS].sort((a, b) => a.chunkId.localeCompare(b.chunkId));
      const chunksText = sortedChunks.map((c) => `[chunk:${c.chunkId}] ${c.content}`).join('\n');
      const productFacts = `${SAMPLE_INPUT.project.productFactsBlob}\n\n${chunksText}`.trimEnd();

      const expectedPrefix = buildPromptCachePrefix({
        systemInstruction: SYSTEM_INSTRUCTION,
        projectName: SAMPLE_INPUT.project.name,
        productFacts,
      });

      expect(prefixText).toBe(expectedPrefix);
    });

    it('byte-stability: same DraftGenInput → byte-identical prefix on two calls', async () => {
      await service.generateDraft(SAMPLE_INPUT);
      await service.generateDraft(SAMPLE_INPUT);

      const [call1] = createFn.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming];
      const [call2] = createFn.mock.calls[1] as [Anthropic.MessageCreateParamsNonStreaming];
      const system1 = call1.system as Anthropic.TextBlockParam[];
      const system2 = call2.system as Anthropic.TextBlockParam[];

      expect(system1[0]?.text).toBe(system2[0]?.text);
    });
  });

  // ── Per-draft language (Phase 2 / Task 4) ─────────────────────────────────

  describe('email language', () => {
    it('threads a non-en language into the USER prompt, not the cached system block', async () => {
      await service.generateDraft({
        ...SAMPLE_INPUT,
        project: { ...SAMPLE_INPUT.project, language: 'ru' },
      });

      const [callArgs] = createFn.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming];
      const userMessage = callArgs.messages[0]?.content as string;
      expect(userMessage).toContain('Write the subject and body entirely in ru (BCP-47)');

      // The cached system block must NOT carry the per-project language — that
      // would invalidate the prompt cache for every language.
      const systemBlocks = callArgs.system as Anthropic.TextBlockParam[];
      expect(systemBlocks[0]?.text ?? '').not.toContain('BCP-47');
    });

    it('emits no language directive for the en default (unchanged behaviour)', async () => {
      await service.generateDraft({
        ...SAMPLE_INPUT,
        project: { ...SAMPLE_INPUT.project, language: 'en' },
      });

      const [callArgs] = createFn.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming];
      const userMessage = callArgs.messages[0]?.content as string;
      expect(userMessage).not.toContain('BCP-47');
    });
  });

  // ── (c) RAG queryTopK called with k = KB_RAG_TOP_K ───────────────────────

  describe('RAG retrieval', () => {
    it('(c) calls rag.queryTopK with k = KB_RAG_TOP_K (default 5)', async () => {
      await service.generateDraft(SAMPLE_INPUT);

      expect(ragMock.queryTopK).toHaveBeenCalledTimes(1);
      expect(ragMock.queryTopK).toHaveBeenCalledWith(
        SAMPLE_INPUT.projectId,
        MOCK_EMBEDDING,
        5, // KB_RAG_TOP_K default
      );
    });
  });

  // ── (d) successful path ───────────────────────────────────────────────────

  describe('successful path', () => {
    it('(d) returns parsed + rawResponse + retrievedChunks with body_text ≤150 words', async () => {
      const result = await service.generateDraft(SAMPLE_INPUT);

      expect(result).toHaveProperty('parsed');
      expect(result).toHaveProperty('rawResponse');
      expect(result).toHaveProperty('retrievedChunks');

      expect(result.retrievedChunks).toEqual(MOCK_CHUNKS);

      // body_text word count ≤150
      const words = result.parsed.body_text.trim().split(/\s+/);
      expect(words.length).toBeLessThanOrEqual(150);
    });
  });

  // ── (e) invalid JSON → DraftGenerationError INVALID_JSON ─────────────────

  describe('error handling', () => {
    it('(e) invalid JSON in response → throws DraftGenerationError with code INVALID_JSON', async () => {
      createFn = jest.fn().mockResolvedValue(makeMockMessage('this is not JSON {{{'));
      anthropicProviderMock = makeAnthropicProviderMock(createFn);

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          ClaudeDraftService,
          { provide: AnthropicProvider, useValue: anthropicProviderMock },
          { provide: KnowledgeRagService, useValue: ragMock },
          { provide: EmbeddingAdapter, useValue: embeddingAdapterMock },
          { provide: ConfigService, useValue: makeConfigServiceMock() },
        ],
      }).compile();

      const svc = module.get<ClaudeDraftService>(ClaudeDraftService);

      await expect(svc.generateDraft(SAMPLE_INPUT)).rejects.toMatchObject({
        code: 'INVALID_JSON',
      });
      await expect(svc.generateDraft(SAMPLE_INPUT)).rejects.toBeInstanceOf(DraftGenerationError);
    });

    it('(f) schema mismatch (subject 51 chars) → throws DraftGenerationError with code SCHEMA_MISMATCH', async () => {
      const badJson = {
        ...makeValidDraftJson(),
        subject: 'A'.repeat(51), // violates max(50)
      };

      createFn = jest.fn().mockResolvedValue(makeMockMessage(JSON.stringify(badJson)));
      anthropicProviderMock = makeAnthropicProviderMock(createFn);

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          ClaudeDraftService,
          { provide: AnthropicProvider, useValue: anthropicProviderMock },
          { provide: KnowledgeRagService, useValue: ragMock },
          { provide: EmbeddingAdapter, useValue: embeddingAdapterMock },
          { provide: ConfigService, useValue: makeConfigServiceMock() },
        ],
      }).compile();

      const svc = module.get<ClaudeDraftService>(ClaudeDraftService);

      await expect(svc.generateDraft(SAMPLE_INPUT)).rejects.toMatchObject({
        code: 'SCHEMA_MISMATCH',
      });
      await expect(svc.generateDraft(SAMPLE_INPUT)).rejects.toBeInstanceOf(DraftGenerationError);
    });

    it('Anthropic API error → throws DraftGenerationError with code API_ERROR', async () => {
      createFn = jest.fn().mockRejectedValue(new Error('Network timeout'));
      anthropicProviderMock = makeAnthropicProviderMock(createFn);

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          ClaudeDraftService,
          { provide: AnthropicProvider, useValue: anthropicProviderMock },
          { provide: KnowledgeRagService, useValue: ragMock },
          { provide: EmbeddingAdapter, useValue: embeddingAdapterMock },
          { provide: ConfigService, useValue: makeConfigServiceMock() },
        ],
      }).compile();

      const svc = module.get<ClaudeDraftService>(ClaudeDraftService);

      await expect(svc.generateDraft(SAMPLE_INPUT)).rejects.toMatchObject({
        code: 'API_ERROR',
      });
    });
  });
});
