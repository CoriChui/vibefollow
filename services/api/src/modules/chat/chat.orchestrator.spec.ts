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
import { AnthropicProvider } from '../ai-engine/anthropic.provider.js';
import { KnowledgeRagService } from '../knowledge-base/index.js';
import { EmbeddingAdapter } from '../ai-engine/embedding.adapter.js';
import { TrackedUsersService } from '../tracked-users/tracked-users.service.js';
import { PrismaService } from '../../database/prisma.service.js';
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

function makeConfigServiceMock() {
  const env: Record<string, unknown> = {
    ANTHROPIC_CHAT_MODEL: MODEL_ID,
    CHAT_TOOL_HOP_LIMIT: 8,
    ANTHROPIC_API_KEY: 'test-key',
    OPENAI_API_KEY: 'test-openai-key',
    DATABASE_URL: 'postgresql://test:test@localhost:5432/test',
    JWT_SECRET: 'test-secret-that-is-at-least-32-chars!!',
    ENCRYPTION_KEY: 'a'.repeat(64),
  };
  return { get: jest.fn((key: string) => env[key]) };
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

function makeAnthropicProviderMock(createFn: jest.Mock) {
  return {
    getClient: jest.fn().mockReturnValue({ messages: { create: createFn } }),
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
        { provide: AnthropicProvider, useValue: makeAnthropicProviderMock(createFn) },
        { provide: KnowledgeRagService, useValue: makeRagMock() },
        { provide: EmbeddingAdapter, useValue: makeEmbeddingAdapterMock() },
        { provide: TrackedUsersService, useValue: makeTrackedUsersServiceMock() },
        { provide: PrismaService, useValue: makePrismaServiceMock() },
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
});
