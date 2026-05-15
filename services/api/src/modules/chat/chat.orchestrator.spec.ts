/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/require-await */
/**
 * Unit tests for ChatOrchestrator.
 * TZ=UTC enforced by jest.setup.cjs.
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
import type { ChatOrchestratorInput } from './chat.types.js';

const MODEL_ID = 'claude-haiku-4-5-20251022';

// ── Helpers ────────────────────────────────────────────────────────────────────

function makeEndTurnResponse(text = 'Hello!'): Anthropic.Message {
  return {
    id: 'msg-test',
    type: 'message',
    role: 'assistant',
    model: MODEL_ID,
    content: [{ type: 'text', text }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: {
      input_tokens: 100,
      output_tokens: 50,
      cache_creation_input_tokens: 20,
      cache_read_input_tokens: 10,
    },
  } as unknown as Anthropic.Message;
}

function makeToolUseResponse(toolName: string, toolInput: unknown): Anthropic.Message {
  return {
    id: 'msg-tool',
    type: 'message',
    role: 'assistant',
    model: MODEL_ID,
    content: [
      {
        type: 'tool_use',
        id: 'tu_abc123',
        name: toolName,
        input: toolInput,
      },
    ],
    stop_reason: 'tool_use',
    stop_sequence: null,
    usage: {
      input_tokens: 200,
      output_tokens: 30,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 50,
    },
  } as unknown as Anthropic.Message;
}

const SONNET_MODEL_ID = 'claude-sonnet-4-6';

function makeConfigServiceMock() {
  const env: Record<string, unknown> = {
    ANTHROPIC_CHAT_MODEL: MODEL_ID,
    ANTHROPIC_CHAT_MODEL_SONNET: SONNET_MODEL_ID,
    CHAT_TOOL_HOP_LIMIT: 8,
    ANTHROPIC_API_KEY: 'test-key',
    OPENAI_API_KEY: 'test-openai-key',
    DATABASE_URL: 'postgresql://test:test@localhost:5432/test',
    JWT_SECRET: 'test-secret-that-is-at-least-32-chars!!',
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

function makeSessionServiceMock() {
  return {
    loadWindow: jest.fn().mockResolvedValue({
      messages: [],
      summarySoFar: null,
      projectId: 'proj-1',
    }),
    appendMessage: jest.fn().mockResolvedValue('msg-id'),
    bumpUsage: jest.fn().mockResolvedValue(undefined),
    findOrCreateActive: jest.fn().mockResolvedValue('session-1'),
    validateProjectBinding: jest.fn().mockResolvedValue(undefined),
  };
}

function makeToolRegistryMock() {
  return {
    execute: jest.fn().mockResolvedValue({ rowCount: 0, users: [] }),
    onModuleInit: jest.fn(),
  };
}

/**
 * The orchestrator switched from `messages.create()` to `messages.stream()`
 * for live SSE delta forwarding. The mock here keeps the existing test
 * surface (a single `createFn` that resolves to a final Message) by
 * routing it through a stream stub that immediately exposes
 * `finalMessage()` and provides an empty async-iterable for the consumer's
 * `for await` loop. Tests don't assert on individual stream frames yet —
 * only on the assembled final message — so the empty iterator is correct.
 */
function makeAnthropicProviderMock(createFn: jest.Mock) {
  return {
    getClient: jest.fn().mockReturnValue({
      messages: {
        stream: jest.fn().mockImplementation((...args: unknown[]) => {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const finalPromise = (createFn as any)(...args);
          const empty: AsyncIterable<unknown> = {
            // eslint-disable-next-line require-yield
            [Symbol.asyncIterator]: async function* () {
              return;
            },
          };
          return {
            ...empty,
            finalMessage: () => finalPromise,
          };
        }),
      },
    }),
  };
}

function makeRagMock() {
  return { queryTopK: jest.fn().mockResolvedValue([]) };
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
  sessionId: 'session-1',
  projectId: 'proj-1',
  founderId: 'founder-1',
  userMessage: 'Hello, how many users do I have?',
  pageContext: '/dashboard',
};

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('ChatOrchestrator', () => {
  let orchestrator: ChatOrchestrator;
  let createFn: jest.Mock;
  let sessionMock: ReturnType<typeof makeSessionServiceMock>;

  async function buildModule(createFnOverride?: jest.Mock) {
    createFn = createFnOverride ?? jest.fn().mockResolvedValue(makeEndTurnResponse());
    sessionMock = makeSessionServiceMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatOrchestrator,
        { provide: ConfigService, useValue: makeConfigServiceMock() },
        { provide: ChatSessionService, useValue: sessionMock },
        { provide: ChatToolRegistry, useValue: makeToolRegistryMock() },
        { provide: ChatModelRouterService, useValue: makeModelRouterMock() },
        { provide: CONFIRMATION_STORE, useValue: makeConfirmationStoreMock() },
        { provide: AnthropicProvider, useValue: makeAnthropicProviderMock(createFn) },
        { provide: KnowledgeRagService, useValue: makeRagMock() },
        { provide: EmbeddingAdapter, useValue: makeEmbeddingAdapterMock() },
        { provide: TrackedUsersService, useValue: makeTrackedUsersServiceMock() },
        { provide: PrismaService, useValue: makePrismaServiceMock() },
        // Write-tool services — provided as no-op mocks so the orchestrator can be constructed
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

    orchestrator = module.get<ChatOrchestrator>(ChatOrchestrator);
  }

  describe('system array shape', () => {
    it('passes 4-block system array with cache_control on blocks 0 and 1', async () => {
      await buildModule();
      await orchestrator.run(BASE_INPUT);

      expect(createFn).toHaveBeenCalledTimes(1);
      const [callArgs] = createFn.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming];
      const system = callArgs.system as Anthropic.Messages.TextBlockParam[];

      expect(system).toHaveLength(4);
      expect(system[0]?.cache_control).toEqual({ type: 'ephemeral' });
      expect(system[1]?.cache_control).toEqual({ type: 'ephemeral' });
      expect(system[2]?.cache_control).toBeUndefined();
      expect(system[3]?.cache_control).toBeUndefined();
    });

    it('block 0 contains CHAT_SYSTEM_PROMPT', async () => {
      await buildModule();
      await orchestrator.run(BASE_INPUT);

      const [callArgs] = createFn.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming];
      const system = callArgs.system as Anthropic.Messages.TextBlockParam[];

      // Block 0 must be CHAT_SYSTEM_PROMPT
      expect(system[0]?.text).toContain('AI Revenue Manager assistant');
    });

    it('block 3 contains pageContext and summarySoFar', async () => {
      await buildModule();
      await orchestrator.run(BASE_INPUT);

      const [callArgs] = createFn.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming];
      const system = callArgs.system as Anthropic.Messages.TextBlockParam[];

      expect(system[3]?.text).toContain('Page: /dashboard');
      expect(system[3]?.text).toContain('Summary:');
    });
  });

  describe('model id', () => {
    it('uses ANTHROPIC_CHAT_MODEL from config', async () => {
      await buildModule();
      await orchestrator.run(BASE_INPUT);

      const [callArgs] = createFn.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming];
      expect(callArgs.model).toBe(MODEL_ID);
    });
  });

  describe('end_turn path', () => {
    it('stops after one call when stop_reason is end_turn', async () => {
      await buildModule(jest.fn().mockResolvedValue(makeEndTurnResponse('Done!')));
      const result = await orchestrator.run(BASE_INPUT);

      expect(createFn).toHaveBeenCalledTimes(1);
      expect(result.messages.length).toBeGreaterThan(0);
    });

    it('aggregates usage correctly', async () => {
      await buildModule();
      const result = await orchestrator.run(BASE_INPUT);

      expect(result.usage.inputTokens).toBe(100);
      expect(result.usage.outputTokens).toBe(50);
      expect(result.usage.cacheWriteTokens).toBe(20);
      expect(result.usage.cacheReadTokens).toBe(10);
    });
  });

  describe('one-tool round trip', () => {
    it('calls Anthropic twice: once for tool_use, once after tool_result', async () => {
      const firstCall = makeToolUseResponse('af_list_users', { limit: 5 });
      const secondCall = makeEndTurnResponse('You have 0 users.');

      await buildModule(
        jest.fn().mockResolvedValueOnce(firstCall).mockResolvedValueOnce(secondCall),
      );

      const result = await orchestrator.run(BASE_INPUT);

      expect(createFn).toHaveBeenCalledTimes(2);
      expect(result.usage.inputTokens).toBe(100 + 200); // both calls aggregated
    });
  });

  describe('hop-limit cap', () => {
    it('stops after hop limit and does not loop infinitely', async () => {
      // Always return tool_use — should terminate at hop limit
      const alwaysToolUse = jest
        .fn()
        .mockResolvedValue(makeToolUseResponse('af_list_users', { limit: 5 }));

      await buildModule(alwaysToolUse);
      // hop limit is 8 from config; we expect at most hopLimit+1 calls
      await orchestrator.run(BASE_INPUT);

      // Should stop at hop limit (8) + 1 initial call = at most 9 calls
      expect(alwaysToolUse.mock.calls.length).toBeLessThanOrEqual(10);
    });
  });

  describe('confirmation flow', () => {
    it('emits confirmation_required event for a tool with confirmationRequired: true', async () => {
      // af_pause_project has confirmationRequired: true
      const toolUseResponse = makeToolUseResponse('af_pause_project', { reason: 'test' });
      const endTurnResponse = makeEndTurnResponse('Waiting for your confirmation.');

      await buildModule(
        jest.fn().mockResolvedValueOnce(toolUseResponse).mockResolvedValueOnce(endTurnResponse),
      );

      const emittedEvents: unknown[] = [];
      await orchestrator.run({
        ...BASE_INPUT,
        emitEvent: (event) => emittedEvents.push(event),
      });

      const confirmationEvent = emittedEvents.find(
        (e) => (e as { type: string }).type === 'confirmation_required',
      );
      expect(confirmationEvent).toBeDefined();
      const typedEvent = confirmationEvent as {
        type: string;
        toolName: string;
        token: string;
        args: Record<string, unknown>;
      };
      expect(typedEvent.toolName).toBe('af_pause_project');
      expect(typeof typedEvent.token).toBe('string');
    });

    it('does NOT emit confirmation_required for a read-only tool', async () => {
      const toolUseResponse = makeToolUseResponse('af_list_users', { limit: 5 });
      const endTurnResponse = makeEndTurnResponse('You have 0 users.');

      await buildModule(
        jest.fn().mockResolvedValueOnce(toolUseResponse).mockResolvedValueOnce(endTurnResponse),
      );

      const emittedEvents: unknown[] = [];
      await orchestrator.run({
        ...BASE_INPUT,
        emitEvent: (event) => emittedEvents.push(event),
      });

      const confirmationEvent = emittedEvents.find(
        (e) => (e as { type: string }).type === 'confirmation_required',
      );
      expect(confirmationEvent).toBeUndefined();
    });

    it('consumes token and executes tool when confirmationToken is present in args', async () => {
      const pendingAction = {
        toolName: 'af_pause_project',
        args: { reason: 'test' },
        founderId: 'founder-1',
        projectId: 'proj-1',
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      };

      // First call: tool_use with confirmationToken already present (simulating second invocation)
      const toolUseResponse = makeToolUseResponse('af_pause_project', {
        reason: 'test',
        confirmationToken: 'valid-token.hmac',
      });
      const endTurnResponse = makeEndTurnResponse('Project paused.');

      const consumeMock = jest.fn().mockResolvedValue(pendingAction);
      const registryExecuteMock = jest
        .fn()
        .mockResolvedValue({ projectId: 'proj-1', status: 'paused_manual' });

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          ChatOrchestrator,
          { provide: ConfigService, useValue: makeConfigServiceMock() },
          { provide: ChatSessionService, useValue: makeSessionServiceMock() },
          {
            provide: ChatToolRegistry,
            useValue: { execute: registryExecuteMock, onModuleInit: jest.fn() },
          },
          { provide: ChatModelRouterService, useValue: makeModelRouterMock() },
          {
            provide: CONFIRMATION_STORE,
            useValue: {
              create: jest.fn().mockResolvedValue('token.hmac'),
              consume: consumeMock,
              revoke: jest.fn(),
            },
          },
          {
            provide: AnthropicProvider,
            useValue: makeAnthropicProviderMock(
              jest
                .fn()
                .mockResolvedValueOnce(toolUseResponse)
                .mockResolvedValueOnce(endTurnResponse),
            ),
          },
          { provide: KnowledgeRagService, useValue: makeRagMock() },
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

      const orch = module.get<ChatOrchestrator>(ChatOrchestrator);
      await orch.run(BASE_INPUT);

      expect(consumeMock).toHaveBeenCalledWith('valid-token.hmac');
      expect(registryExecuteMock).toHaveBeenCalledWith(
        'af_pause_project',
        { reason: 'test' },
        expect.objectContaining({ idempotencyKey: 'valid-token.hmac' }),
      );
    });

    it('returns invalid_token error when consume returns null', async () => {
      const toolUseResponse = makeToolUseResponse('af_pause_project', {
        reason: 'test',
        confirmationToken: 'expired-token.hmac',
      });
      const endTurnResponse = makeEndTurnResponse('I could not execute the action.');

      const consumeMock = jest.fn().mockResolvedValue(null); // expired

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          ChatOrchestrator,
          { provide: ConfigService, useValue: makeConfigServiceMock() },
          { provide: ChatSessionService, useValue: makeSessionServiceMock() },
          { provide: ChatToolRegistry, useValue: makeToolRegistryMock() },
          { provide: ChatModelRouterService, useValue: makeModelRouterMock() },
          {
            provide: CONFIRMATION_STORE,
            useValue: {
              create: jest.fn(),
              consume: consumeMock,
              revoke: jest.fn(),
            },
          },
          {
            provide: AnthropicProvider,
            useValue: makeAnthropicProviderMock(
              jest
                .fn()
                .mockResolvedValueOnce(toolUseResponse)
                .mockResolvedValueOnce(endTurnResponse),
            ),
          },
          { provide: KnowledgeRagService, useValue: makeRagMock() },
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

      const orch = module.get<ChatOrchestrator>(ChatOrchestrator);
      // Should not throw — the orchestrator handles the null gracefully
      await expect(orch.run(BASE_INPUT)).resolves.toBeDefined();
      expect(consumeMock).toHaveBeenCalledWith('expired-token.hmac');
    });
  });

  describe('model routing', () => {
    it('emits model_switched event when router returns switched: true', async () => {
      // Override: make the model router report a switch
      const switchingRouter = {
        resolveModel: jest.fn().mockReturnValue({
          model: SONNET_MODEL_ID,
          switched: true,
          from: MODEL_ID,
        }),
        isPromoted: jest.fn().mockReturnValue(true),
        haikuModel: MODEL_ID,
        sonnetModel: SONNET_MODEL_ID,
      };

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          ChatOrchestrator,
          { provide: ConfigService, useValue: makeConfigServiceMock() },
          { provide: ChatSessionService, useValue: makeSessionServiceMock() },
          { provide: ChatToolRegistry, useValue: makeToolRegistryMock() },
          { provide: ChatModelRouterService, useValue: switchingRouter },
          { provide: CONFIRMATION_STORE, useValue: makeConfirmationStoreMock() },
          {
            provide: AnthropicProvider,
            useValue: makeAnthropicProviderMock(jest.fn().mockResolvedValue(makeEndTurnResponse())),
          },
          { provide: KnowledgeRagService, useValue: makeRagMock() },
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

      const orch = module.get<ChatOrchestrator>(ChatOrchestrator);

      const emittedEvents: unknown[] = [];
      await orch.run({ ...BASE_INPUT, emitEvent: (e) => emittedEvents.push(e) });

      const switchedEvent = emittedEvents.find(
        (e) => (e as { type: string }).type === 'model_switched',
      );
      expect(switchedEvent).toBeDefined();
      const typedEvent = switchedEvent as { from: string; to: string };
      expect(typedEvent.from).toBe(MODEL_ID);
      expect(typedEvent.to).toBe(SONNET_MODEL_ID);
    });

    it('uses the model resolved by ChatModelRouterService in the Anthropic API call', async () => {
      const switchingRouter = {
        resolveModel: jest.fn().mockReturnValue({
          model: SONNET_MODEL_ID,
          switched: true,
          from: MODEL_ID,
        }),
        isPromoted: jest.fn(),
        haikuModel: MODEL_ID,
        sonnetModel: SONNET_MODEL_ID,
      };

      const apiCreateFn = jest.fn().mockResolvedValue(makeEndTurnResponse());

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          ChatOrchestrator,
          { provide: ConfigService, useValue: makeConfigServiceMock() },
          { provide: ChatSessionService, useValue: makeSessionServiceMock() },
          { provide: ChatToolRegistry, useValue: makeToolRegistryMock() },
          { provide: ChatModelRouterService, useValue: switchingRouter },
          { provide: CONFIRMATION_STORE, useValue: makeConfirmationStoreMock() },
          { provide: AnthropicProvider, useValue: makeAnthropicProviderMock(apiCreateFn) },
          { provide: KnowledgeRagService, useValue: makeRagMock() },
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

      const orch = module.get<ChatOrchestrator>(ChatOrchestrator);
      await orch.run(BASE_INPUT);

      const [callArgs] = apiCreateFn.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming];
      expect(callArgs.model).toBe(SONNET_MODEL_ID);
    });
  });

  // ── executeConfirmation — write-tool token-redemption path ─────────────────
  //
  // Covers branches at chat.orchestrator.ts:124-185 — the founder-driven
  // POST /chat/sessions/:id/confirmations entrypoint. Each branch is a
  // real failure mode (lost token, leaked token, stale session).
  describe('executeConfirmation', () => {
    interface ConfirmContext {
      orch: ChatOrchestrator;
      prisma: ReturnType<typeof makePrismaServiceMock> & {
        chatSession: { findFirst: jest.Mock };
      };
      confirmation: ReturnType<typeof makeConfirmationStoreMock>;
      toolRegistry: ReturnType<typeof makeToolRegistryMock>;
    }

    async function buildConfirmModule(): Promise<ConfirmContext> {
      const prisma = {
        ...makePrismaServiceMock(),
        chatSession: { findFirst: jest.fn() },
      };
      const confirmation = makeConfirmationStoreMock();
      const toolRegistry = makeToolRegistryMock();

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          ChatOrchestrator,
          { provide: ConfigService, useValue: makeConfigServiceMock() },
          { provide: ChatSessionService, useValue: makeSessionServiceMock() },
          { provide: ChatToolRegistry, useValue: toolRegistry },
          { provide: ChatModelRouterService, useValue: makeModelRouterMock() },
          { provide: CONFIRMATION_STORE, useValue: confirmation },
          {
            provide: AnthropicProvider,
            useValue: makeAnthropicProviderMock(jest.fn()),
          },
          { provide: KnowledgeRagService, useValue: makeRagMock() },
          { provide: EmbeddingAdapter, useValue: makeEmbeddingAdapterMock() },
          { provide: TrackedUsersService, useValue: makeTrackedUsersServiceMock() },
          { provide: PrismaService, useValue: prisma },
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

      const orch = module.get<ChatOrchestrator>(ChatOrchestrator);
      return { orch, prisma, confirmation, toolRegistry };
    }

    it('throws session_not_found when no chat session matches founder + sessionId', async () => {
      const { orch, prisma } = await buildConfirmModule();
      prisma.chatSession.findFirst.mockResolvedValue(null);
      await expect(
        orch.executeConfirmedAction({
          sessionId: 'session-1',
          founderId: 'founder-1',
          token: 'tok.hmac',
        }),
      ).rejects.toThrow('session_not_found');
    });

    it('throws session_not_found when session row has null projectId (untethered)', async () => {
      const { orch, prisma } = await buildConfirmModule();
      prisma.chatSession.findFirst.mockResolvedValue({
        id: 'session-1',
        projectId: null,
      });
      await expect(
        orch.executeConfirmedAction({
          sessionId: 'session-1',
          founderId: 'founder-1',
          token: 'tok.hmac',
        }),
      ).rejects.toThrow('session_not_found');
    });

    it('throws invalid_token when ConfirmationStore.consume returns null (expired/used/bad sig)', async () => {
      const { orch, prisma, confirmation } = await buildConfirmModule();
      prisma.chatSession.findFirst.mockResolvedValue({
        id: 'session-1',
        projectId: 'proj-1',
      });
      confirmation.consume.mockResolvedValue(null);
      await expect(
        orch.executeConfirmedAction({
          sessionId: 'session-1',
          founderId: 'founder-1',
          token: 'tok.hmac',
        }),
      ).rejects.toThrow('invalid_token');
    });

    it('throws invalid_token on cross-founder token leakage (founderId mismatch)', async () => {
      const { orch, prisma, confirmation } = await buildConfirmModule();
      prisma.chatSession.findFirst.mockResolvedValue({
        id: 'session-1',
        projectId: 'proj-1',
      });
      confirmation.consume.mockResolvedValue({
        toolName: 'af_pause_user',
        args: { userId: 'u-1' },
        founderId: 'OTHER_FOUNDER',
        projectId: 'proj-1',
      });
      await expect(
        orch.executeConfirmedAction({
          sessionId: 'session-1',
          founderId: 'founder-1',
          token: 'tok.hmac',
        }),
      ).rejects.toThrow('invalid_token');
    });

    it('throws invalid_token on cross-project token leakage (projectId mismatch)', async () => {
      const { orch, prisma, confirmation } = await buildConfirmModule();
      prisma.chatSession.findFirst.mockResolvedValue({
        id: 'session-1',
        projectId: 'proj-1',
      });
      confirmation.consume.mockResolvedValue({
        toolName: 'af_pause_user',
        args: { userId: 'u-1' },
        founderId: 'founder-1',
        projectId: 'OTHER_PROJECT',
      });
      await expect(
        orch.executeConfirmedAction({
          sessionId: 'session-1',
          founderId: 'founder-1',
          token: 'tok.hmac',
        }),
      ).rejects.toThrow('invalid_token');
    });

    it('happy path: dispatches the tool with the consumed args + token as idempotencyKey', async () => {
      const { orch, prisma, confirmation, toolRegistry } = await buildConfirmModule();
      prisma.chatSession.findFirst.mockResolvedValue({
        id: 'session-1',
        projectId: 'proj-1',
      });
      confirmation.consume.mockResolvedValue({
        toolName: 'af_pause_user',
        args: { userId: 'u-1' },
        founderId: 'founder-1',
        projectId: 'proj-1',
      });
      toolRegistry.execute.mockResolvedValue({ ok: true, pausedAt: new Date() });

      const result = await orch.executeConfirmedAction({
        sessionId: 'session-1',
        founderId: 'founder-1',
        token: 'tok.hmac',
      });

      expect(result.ok).toBe(true);
      expect(result.toolName).toBe('af_pause_user');
      expect(toolRegistry.execute).toHaveBeenCalledWith(
        'af_pause_user',
        { userId: 'u-1' },
        expect.objectContaining({
          projectId: 'proj-1',
          founderId: 'founder-1',
          executorKind: 'in-process',
          idempotencyKey: 'tok.hmac',
        }),
      );
    });
  });
});
