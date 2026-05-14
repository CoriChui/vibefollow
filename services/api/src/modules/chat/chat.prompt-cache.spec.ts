/**
 * chat.prompt-cache.spec.ts
 *
 * Prompt-cache contract enforced as code invariants (business_rule 2).
 *
 * These tests verify that:
 *   1. The 4-block system array is shaped correctly with cache_control on blocks 0+1.
 *   2. Cacheable system blocks (0, 1, 2) are byte-equal across turns in the same session.
 *   3. The tools array is byte-equal across turns (no sort regressions).
 *   4. CostTracker computes the cache-read discount correctly when cache_read tokens dominate.
 *
 * The live ≥30% cache hit-rate is a manual smoke — see CLAUDE.md in this module.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import type Anthropic from '@anthropic-ai/sdk';
import { ChatOrchestrator } from './chat.orchestrator.js';
import { ChatSessionService } from './chat.session.service.js';
import { ChatToolRegistry } from './chat.tool-registry.js';
import { ChatModelRouterService } from './model-router/chat-model-router.service.js';
import { CONFIRMATION_STORE } from './confirmation/confirmation.module.js';
import { AnthropicProvider } from '../ai-engine/anthropic.provider.js';
import { KnowledgeRagService } from '../knowledge-base/index.js';
import { EmbeddingAdapter } from '../ai-engine/embedding.adapter.js';
import { TrackedUsersService } from '../tracked-users/tracked-users.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { DraftActionsService } from '../drafts/drafts.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { ApiKeyService } from '../api-keys/api-key.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { ComponentPatchService } from '../templates/components/component-patch.service.js';
import { DryRunCountService } from '../trigger-rules/dry-run-count.service.js';
import { AgentActionWriter } from './agent-action-writer.service.js';
import { ReplyDraftService } from '../reply-handling/reply-draft.service.js';
import { AudiencesService } from '../audiences/audiences.service.js';
import { SequencesService } from '../sequences/sequences.service.js';
import { SequenceEnrollmentService } from '../sequences/sequence-enrollment.service.js';
import { TestEmailService } from '../email-sending/test-email.service.js';
import { InsightsService } from '../insights/insights.service.js';
import { MetricsCatalogueService } from './metrics-catalogue.service.js';
import { CostTracker } from './cost-tracker.js';
import { createAnthropicRecorder } from '../../test/anthropic-recorder.test-util.js';
import type { ChatOrchestratorInput } from './chat.types.js';

const MODEL_ID = 'claude-haiku-4-5-20251022';

const PROJECT_KB_EXCERPT = 'Product overview: AI Revenue Manager helps SaaS founders grow revenue.';

// ── Mock factories ─────────────────────────────────────────────────────────────

const SONNET_MODEL_ID = 'claude-sonnet-4-7-20250929';

function makeConfigServiceMock() {
  const env: Record<string, unknown> = {
    ANTHROPIC_CHAT_MODEL: MODEL_ID,
    ANTHROPIC_CHAT_MODEL_SONNET: SONNET_MODEL_ID,
    CHAT_TOOL_HOP_LIMIT: 8,
    ANTHROPIC_API_KEY: 'sk-ant-test',
    OPENAI_API_KEY: 'sk-openai-test',
    DATABASE_URL: 'postgresql://x:x@localhost/x',
    JWT_SECRET: 'a'.repeat(40),
    ENCRYPTION_KEY: 'a'.repeat(64),
  };
  return {
    get: jest.fn((key: string) => env[key]),
    getOrThrow: jest.fn((key: string) => {
      const val = env[key];
      if (val === undefined) throw new Error(`Missing env: ${key}`);
      return val;
    }),
  };
}

function makeModelRouterMock() {
  return {
    resolveModel: jest.fn().mockReturnValue({ model: MODEL_ID, switched: false }),
    isPromoted: jest.fn().mockReturnValue(false),
    haikuModel: MODEL_ID,
    sonnetModel: SONNET_MODEL_ID,
  };
}

function makeConfirmationStoreMock() {
  return {
    create: jest.fn().mockResolvedValue('test-token.hmac'),
    consume: jest.fn().mockResolvedValue(null),
    revoke: jest.fn().mockResolvedValue(undefined),
  };
}

function makeSessionServiceMock(kbExcerpt = PROJECT_KB_EXCERPT) {
  return {
    loadWindow: jest.fn().mockResolvedValue({
      messages: [],
      summarySoFar: null,
      projectId: 'proj-cache-1',
    }),
    appendMessage: jest.fn().mockResolvedValue('msg-id'),
    bumpUsage: jest.fn().mockResolvedValue(undefined),
    findOrCreateActive: jest.fn().mockResolvedValue('session-cache-1'),
    validateProjectBinding: jest.fn().mockResolvedValue(undefined),
    _kbExcerpt: kbExcerpt,
  };
}

function makeToolRegistryMock() {
  return {
    execute: jest.fn().mockResolvedValue({ rowCount: 0, users: [] }),
    onModuleInit: jest.fn(),
  };
}

function makeRagMock(excerpt = PROJECT_KB_EXCERPT) {
  return {
    queryTopK: jest.fn().mockResolvedValue([{ content: excerpt }]),
  };
}

function makeEmbeddingAdapterMock() {
  return { embedOne: jest.fn().mockResolvedValue(Array(1536).fill(0)) };
}

function makeTrackedUsersServiceMock() {
  return { listForProject: jest.fn().mockResolvedValue({ data: [], total: 0 }) };
}

function makePrismaServiceMock() {
  return {
    trackedUser: { findFirst: jest.fn(), groupBy: jest.fn() },
    event: { findMany: jest.fn() },
    emailSendLog: { groupBy: jest.fn() },
    draft: { count: jest.fn() },
    reply: { count: jest.fn() },
  };
}

const BASE_INPUT: ChatOrchestratorInput = {
  sessionId: 'session-cache-1',
  projectId: 'proj-cache-1',
  founderId: 'founder-cache-1',
  userMessage: 'How many users do I have?',
  pageContext: '/dashboard',
};

// ── Build module helper ────────────────────────────────────────────────────────

async function buildOrchestrator(
  recorderClient: Pick<Anthropic, 'messages'>,
  ragMock?: ReturnType<typeof makeRagMock>,
  sessionMock?: ReturnType<typeof makeSessionServiceMock>,
): Promise<ChatOrchestrator> {
  const module: TestingModule = await Test.createTestingModule({
    providers: [
      ChatOrchestrator,
      { provide: ConfigService, useValue: makeConfigServiceMock() },
      { provide: ChatSessionService, useValue: sessionMock ?? makeSessionServiceMock() },
      { provide: ChatToolRegistry, useValue: makeToolRegistryMock() },
      { provide: ChatModelRouterService, useValue: makeModelRouterMock() },
      { provide: CONFIRMATION_STORE, useValue: makeConfirmationStoreMock() },
      {
        provide: AnthropicProvider,
        useValue: {
          getClient: jest.fn().mockReturnValue(recorderClient),
        },
      },
      { provide: KnowledgeRagService, useValue: ragMock ?? makeRagMock() },
      { provide: EmbeddingAdapter, useValue: makeEmbeddingAdapterMock() },
      { provide: TrackedUsersService, useValue: makeTrackedUsersServiceMock() },
      { provide: PrismaService, useValue: makePrismaServiceMock() },
      { provide: DraftActionsService, useValue: {} },
      { provide: SettingsService, useValue: {} },
      { provide: ApiKeyService, useValue: {} },
      { provide: ProjectsService, useValue: {} },
      { provide: ComponentPatchService, useValue: {} },
      { provide: DryRunCountService, useValue: {} },
      { provide: AgentActionWriter, useValue: {} },
      { provide: ReplyDraftService, useValue: {} },
      { provide: AudiencesService, useValue: {} },
      { provide: SequencesService, useValue: {} },
      { provide: SequenceEnrollmentService, useValue: {} },
      { provide: TestEmailService, useValue: {} },
      { provide: InsightsService, useValue: { forProject: jest.fn() } },
      {
        provide: MetricsCatalogueService,
        useValue: { listCatalogue: jest.fn(), query: jest.fn() },
      },
    ],
  }).compile();

  return module.get<ChatOrchestrator>(ChatOrchestrator);
}

// ── Suite ──────────────────────────────────────────────────────────────────────

describe('prompt-cache contract (code invariant)', () => {
  it('turn 1 sends 4-block system array with cache_control on blocks 0 and 1', async () => {
    const recorder = createAnthropicRecorder();
    const orchestrator = await buildOrchestrator(recorder.client);

    await orchestrator.run(BASE_INPUT);

    expect(recorder.calls).toHaveLength(1);
    const system = recorder.calls[0]?.system as Anthropic.Messages.TextBlockParam[];

    expect(system).toHaveLength(4);
    expect(system[0]?.cache_control).toEqual({ type: 'ephemeral' });
    expect(system[1]?.cache_control).toEqual({ type: 'ephemeral' });
    expect(system[2]?.cache_control).toBeUndefined();
    expect(system[3]?.cache_control).toBeUndefined();
  });

  it('turn 2 reusing the same session sends BYTE-EQUAL system blocks 0+1+2 to turn 1', async () => {
    const recorder = createAnthropicRecorder();

    // Both turns use the same KB excerpt — so block 1 should be byte-equal.
    const ragMock = makeRagMock(PROJECT_KB_EXCERPT);
    const sessionMock = makeSessionServiceMock(PROJECT_KB_EXCERPT);

    // Turn 2: loadWindow returns a prior user message to simulate a real second turn.
    let callCount = 0;
    sessionMock.loadWindow = jest.fn().mockImplementation(() => {
      callCount++;
      return Promise.resolve({
        messages: callCount === 1 ? [] : [{ role: 'user', content: BASE_INPUT.userMessage }],
        summarySoFar: null,
        projectId: 'proj-cache-1',
      });
    });

    const orchestrator = await buildOrchestrator(recorder.client, ragMock, sessionMock);

    // Turn 1
    await orchestrator.run(BASE_INPUT);
    // Turn 2 (same sessionId, projectId, KB excerpt)
    await orchestrator.run({ ...BASE_INPUT, userMessage: 'What about revenue?' });

    expect(recorder.calls).toHaveLength(2);

    const sys0 = recorder.calls[0]?.system as Anthropic.Messages.TextBlockParam[];
    const sys1 = recorder.calls[1]?.system as Anthropic.Messages.TextBlockParam[];

    // Blocks 0, 1, 2 must be byte-equal across turns
    expect(JSON.stringify(sys0[0])).toBe(JSON.stringify(sys1[0]));
    expect(JSON.stringify(sys0[1])).toBe(JSON.stringify(sys1[1]));
    expect(JSON.stringify(sys0[2])).toBe(JSON.stringify(sys1[2]));
    // Block 3 (dynamicSessionContext) may differ — that is expected
  });

  it('tools array is byte-equal across turns', async () => {
    const recorder = createAnthropicRecorder();
    const ragMock = makeRagMock(PROJECT_KB_EXCERPT);
    const sessionMock = makeSessionServiceMock(PROJECT_KB_EXCERPT);

    const orchestrator = await buildOrchestrator(recorder.client, ragMock, sessionMock);

    await orchestrator.run(BASE_INPUT);
    await orchestrator.run({ ...BASE_INPUT, userMessage: 'How about this turn?' });

    expect(recorder.calls).toHaveLength(2);

    // Tools array must be byte-equal (catches sort regressions in tool-definitions.ts)
    expect(JSON.stringify(recorder.calls[0]?.tools)).toBe(JSON.stringify(recorder.calls[1]?.tools));
  });

  it('CostTracker computes the discounted cost when cache_read_input_tokens dominate', () => {
    const tracker = new CostTracker();

    // Simulate a turn where cache-read dominates: 300 cache-read tokens, 100 input tokens
    const inputTokens = 100;
    const cacheReadTokens = 300;
    const outputTokens = 50;
    const cacheWriteTokens = 0;

    // Assert: cache-read ratio >= 30%
    const ratio = cacheReadTokens / (inputTokens + cacheReadTokens);
    expect(ratio).toBeGreaterThanOrEqual(0.3);

    const cost = tracker.compute({
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      model: MODEL_ID,
    });

    // Cost with cache-read discount:
    //   input:       100 × 0.25  =  25.0 micro-USD
    //   output:       50 × 1.25  =  62.5 micro-USD
    //   cache-read:  300 × 0.025 =   7.5 micro-USD
    //   total = 95.0 → rounds to 95
    expect(cost).toBe(95);

    // Verify it's cheaper than if all tokens were billed as plain input
    const costWithoutCacheDiscount = tracker.compute({
      inputTokens: inputTokens + cacheReadTokens, // treat cache-read as plain input
      outputTokens,
      cacheReadTokens: 0,
      cacheWriteTokens,
      model: MODEL_ID,
    });

    // Discounted cost < undiscounted cost — the cache-read pricing is working
    expect(cost).toBeLessThan(costWithoutCacheDiscount);
  });
});
