/**
 * SuggestKeyActionsService unit tests.
 * All external dependencies are mocked.
 * TZ=UTC enforced by jest.setup.cjs.
 */

// Set env before imports.
process.env['JWT_SECRET'] = 'a'.repeat(40);
process.env['DATABASE_URL'] = 'postgresql://x:x@localhost/x';
process.env['ANTHROPIC_API_KEY'] = 'sk-ant-test';
process.env['OPENAI_API_KEY'] = 'sk-openai-test';
process.env['ENCRYPTION_KEY'] = 'a'.repeat(64);
process.env['NODE_ENV'] = 'test';

import { Test, TestingModule } from '@nestjs/testing';
import { SuggestKeyActionsService } from './suggest-key-actions.service.js';
import type { AnthropicProvider } from '../ai-engine/index.js';
import type { PrismaService } from '../../database/prisma.service.js';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const PROJECT_ID = '00000000-0000-4000-8000-000000000099';

const PRODUCT_FACTS = {
  product_name: 'Acme SaaS',
  value_prop: 'Automate revenue',
  tariffs: [{ name: 'Pro', price: '$29/mo', summary: 'For power users' }],
  features: [{ name: 'Analytics', summary: 'Deep insights' }],
};

const VALID_CLAUDE_JSON = JSON.stringify({
  suggestions: [
    { name: 'dashboard_created', weight: 8, isConversion: false },
    { name: 'first_integration_connected', weight: 9, isConversion: false },
    { name: 'first_message_sent', weight: 7, isConversion: false },
    { name: 'team_invited', weight: 6, isConversion: false },
    { name: 'subscription_upgraded', weight: 10, isConversion: true },
  ],
});

// ── Mock factories ─────────────────────────────────────────────────────────────

function makeMockPrisma(opts: {
  productFacts?: Record<string, unknown> | null;
  chunks?: Array<{ content: string }>;
}) {
  return {
    productFacts: {
      findUnique: jest
        .fn()
        .mockResolvedValue(
          opts.productFacts !== undefined && opts.productFacts !== null
            ? { id: 'pf-1', projectId: PROJECT_ID, facts: opts.productFacts }
            : null,
        ),
    },
    $queryRawUnsafe: jest.fn().mockResolvedValue(opts.chunks ?? []),
  };
}

function makeMockAnthropicProvider(responseText: string) {
  const createFn = jest.fn().mockResolvedValue({
    content: [{ type: 'text', text: responseText }],
    stop_reason: 'end_turn',
  });
  return {
    getClient: jest.fn().mockReturnValue({
      messages: { create: createFn },
    }),
    _createFn: createFn,
  };
}

// ── Helper to build the service with mocks ────────────────────────────────────

async function buildService(
  mockPrisma: ReturnType<typeof makeMockPrisma>,
  mockAnthropicProvider: ReturnType<typeof makeMockAnthropicProvider>,
): Promise<SuggestKeyActionsService> {
  const module: TestingModule = await Test.createTestingModule({
    providers: [SuggestKeyActionsService],
  })
    .overrideProvider(SuggestKeyActionsService)
    .useFactory({
      factory: () =>
        new SuggestKeyActionsService(
          mockPrisma as unknown as PrismaService,
          mockAnthropicProvider as unknown as AnthropicProvider,
        ),
    })
    .compile();

  return module.get(SuggestKeyActionsService);
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('SuggestKeyActionsService', () => {
  // ── Happy path: Claude returns valid JSON ──────────────────────────────────
  describe('suggestForProject() with productFacts + chunks', () => {
    it('returns 5 suggestions with source "claude"', async () => {
      const mockPrisma = makeMockPrisma({
        productFacts: PRODUCT_FACTS,
        chunks: [{ content: 'This is a KB chunk.' }],
      });
      const mockProvider = makeMockAnthropicProvider(VALID_CLAUDE_JSON);

      const service = await buildService(mockPrisma, mockProvider);
      const result = await service.suggestForProject(PROJECT_ID);

      expect(result.source).toBe('claude');
      expect(result.suggestions).toHaveLength(5);
      expect(result.suggestions[0].name).toBe('dashboard_created');
      expect(result.suggestions[4].isConversion).toBe(true);
    });

    it('calls Anthropic messages.create once', async () => {
      const mockPrisma = makeMockPrisma({
        productFacts: PRODUCT_FACTS,
        chunks: [{ content: 'KB chunk.' }],
      });
      const mockProvider = makeMockAnthropicProvider(VALID_CLAUDE_JSON);

      const service = await buildService(mockPrisma, mockProvider);
      await service.suggestForProject(PROJECT_ID);

      expect(mockProvider._createFn).toHaveBeenCalledTimes(1);
    });
  });

  // ── Fallback: empty productFacts and zero chunks ───────────────────────────
  describe('suggestForProject() with empty productFacts + zero chunks', () => {
    it('returns fallback-default suggestions without calling Claude', async () => {
      const mockPrisma = makeMockPrisma({ productFacts: null, chunks: [] });
      const mockProvider = makeMockAnthropicProvider(VALID_CLAUDE_JSON);

      const service = await buildService(mockPrisma, mockProvider);
      const result = await service.suggestForProject(PROJECT_ID);

      expect(result.source).toBe('fallback-default');
      expect(result.suggestions).toHaveLength(5);
      expect(result.suggestions.some((s) => s.name === 'signup')).toBe(true);
      // Claude should NOT be called
      expect(mockProvider._createFn).not.toHaveBeenCalled();
    });
  });

  // ── Malformed JSON from Claude → graceful fallback ─────────────────────────
  describe('suggestForProject() when Claude returns malformed JSON', () => {
    it('returns fallback-default suggestions with source "fallback-default"', async () => {
      const mockPrisma = makeMockPrisma({
        productFacts: PRODUCT_FACTS,
        chunks: [{ content: 'chunk.' }],
      });
      const mockProvider = makeMockAnthropicProvider('This is definitely not JSON at all!!!');

      const service = await buildService(mockPrisma, mockProvider);
      const result = await service.suggestForProject(PROJECT_ID);

      expect(result.source).toBe('fallback-default');
      expect(result.suggestions).toHaveLength(5);
    });
  });

  // ── Cache: second call hits in-process cache ──────────────────────────────
  describe('suggestForProject() cache behaviour', () => {
    it('calls Claude only once for two successive calls to the same projectId', async () => {
      const mockPrisma = makeMockPrisma({
        productFacts: PRODUCT_FACTS,
        chunks: [{ content: 'chunk.' }],
      });
      const mockProvider = makeMockAnthropicProvider(VALID_CLAUDE_JSON);

      const service = await buildService(mockPrisma, mockProvider);
      const r1 = await service.suggestForProject(PROJECT_ID);
      const r2 = await service.suggestForProject(PROJECT_ID);

      // Both calls return the same result
      expect(r1).toEqual(r2);
      // Anthropic was called only once
      expect(mockProvider._createFn).toHaveBeenCalledTimes(1);
    });
  });

  // ── Claude API error → graceful fallback ─────────────────────────────────
  describe('suggestForProject() when Anthropic API throws', () => {
    it('returns fallback-default suggestions', async () => {
      const mockPrisma = makeMockPrisma({
        productFacts: PRODUCT_FACTS,
        chunks: [{ content: 'chunk.' }],
      });
      const createFn = jest.fn().mockRejectedValue(new Error('Network error'));
      const mockProvider = {
        getClient: jest.fn().mockReturnValue({
          messages: { create: createFn },
        }),
        _createFn: createFn,
      };

      const service = await buildService(mockPrisma, mockProvider);
      const result = await service.suggestForProject(PROJECT_ID);

      expect(result.source).toBe('fallback-default');
      expect(result.suggestions).toHaveLength(5);
    });
  });
});
