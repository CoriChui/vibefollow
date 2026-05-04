/**
 * SlotFillerService unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * Anthropic SDK and Prisma are mocked — no network I/O.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { ZodError } from 'zod';
import { SlotFillerService } from '../slot-filler.service.js';
import { AnthropicProvider } from '../../ai-engine/anthropic.provider.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { CostTracker } from '../../brand-profile/cost-tracker.js';
import { TemplateBudgetExceeded } from '../template-budget-exceeded.js';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';

function makeBrandProfile(vibe: 'minimal' | 'branded_card' | 'editorial' | 'plain' = 'minimal') {
  return {
    id: '00000000-0000-4000-8000-000000000010',
    projectId: PROJECT_ID,
    capturedVersion: 1,
    palette: { primary: '#FF5500', secondary: '#888888', accent: '#AAAAAA', neutral: '#EEEEEE' },
    typography: { display: 'Inter', body: 'Inter', mono: 'monospace' },
    voiceTokens: { tone: ['bold'], voiceSamples: ['Ship fast.', 'Build great things.'] },
    vibe,
    imageHints: { hero: 'photo' },
    rawSnapshot: null,
    capturedFromUrl: 'https://example.com',
    capturedAt: new Date(),
    triggeredBy: 'auto',
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

const FIXTURE_TOKENS = {
  primary: '#FF5500',
  secondary: '#888888',
  accent: '#AAAAAA',
  neutral: '#EEEEEE',
  bg: '#FFFFFF',
  text: '#1F2937',
  font_heading: 'Inter, sans-serif',
  font_body: 'Inter, sans-serif',
  font_mono: 'monospace',
  vibe: 'minimal' as const,
  hero_hint: 'photo' as const,
  logo_url: '',
};

function makeValidSlotsResponse() {
  return {
    content: [
      {
        type: 'tool_use' as const,
        id: 'tool_1',
        name: 'emit_template_slots',
        input: {
          subjectSamples: ['Subject line A', 'Subject line B', 'Subject line C'],
          preheader: 'Preview text for the inbox.',
          greeting: 'Hi there,',
          bodyParagraphs: ['First paragraph.', 'Second paragraph, a bit longer.'],
          ctaText: 'Get started',
        },
      },
    ],
    usage: {
      input_tokens: 200,
      output_tokens: 150,
      cache_creation_input_tokens: 180,
      cache_read_input_tokens: 0,
    },
  };
}

// ── Anthropic mock ────────────────────────────────────────────────────────────

function makeAnthropicMock(responses: unknown[] = [makeValidSlotsResponse()]) {
  const queue = [...responses];
  return {
    getClient: () => ({
      messages: {
        create: jest.fn(() => {
          const response = queue.shift();
          if (!response) throw new Error('No more mock responses');
          return Promise.resolve(response);
        }),
      },
    }),
  };
}

// ── Prisma mock ───────────────────────────────────────────────────────────────

function makePrismaMock(withFacts = false) {
  return {
    productFacts: {
      findUnique: jest.fn(() => {
        if (withFacts) {
          return Promise.resolve({
            facts: { productName: 'AcmeSaaS', homepage: 'https://example.com' },
          });
        }
        return Promise.resolve(null);
      }),
    },
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('SlotFillerService', () => {
  let service: SlotFillerService;
  let anthropicMock: ReturnType<typeof makeAnthropicMock>;
  let prismaMock: ReturnType<typeof makePrismaMock>;

  beforeEach(async () => {
    anthropicMock = makeAnthropicMock();
    prismaMock = makePrismaMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SlotFillerService,
        { provide: AnthropicProvider, useValue: anthropicMock },
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();

    service = module.get(SlotFillerService);
  });

  describe('valid tool-use response', () => {
    it('returns typed Slots with correctly truncated fields', async () => {
      const costTracker = new CostTracker(0.1);
      const bp = makeBrandProfile('minimal');

      const slots = await service.generateSlots({
        brandProfile: bp,
        skeletonName: 'minimal',
        tokens: FIXTURE_TOKENS,
        costTracker,
      });

      expect(slots.subjectSamples).toHaveLength(3);
      expect(typeof slots.preheader).toBe('string');
      expect(typeof slots.greeting).toBe('string');
      expect(slots.bodyParagraphs.length).toBeGreaterThanOrEqual(2);
      expect(typeof slots.ctaText).toBe('string');
    });

    it('accumulates cost on CostTracker after a successful call', async () => {
      const costTracker = new CostTracker(0.1);
      const bp = makeBrandProfile('minimal');

      expect(costTracker.totalUsd).toBe(0);

      await service.generateSlots({
        brandProfile: bp,
        skeletonName: 'minimal',
        tokens: FIXTURE_TOKENS,
        costTracker,
      });

      // input_tokens=200 + output_tokens=150 + cacheWrite=180 (haiku-4-5 pricing)
      // inputCost  = 200/1e6 * 1.0  = 0.0002
      // outputCost = 150/1e6 * 5.0  = 0.00075
      // cacheWrite = 180/1e6 * 1.25 = 0.000225
      // total ≈ 0.000975
      expect(costTracker.totalUsd).toBeGreaterThan(0);
      expect(costTracker.totalUsd).toBeLessThan(0.01);
    });
  });

  describe('invalid tool-use response', () => {
    it('throws ZodError when the tool_use input is missing required fields', async () => {
      // Provide a response that omits 'subjectSamples' (required field)
      const badResponse = {
        content: [
          {
            type: 'tool_use' as const,
            id: 'tool_bad',
            name: 'emit_template_slots',
            input: {
              // subjectSamples missing!
              preheader: 'Preview',
              greeting: 'Hi,',
              bodyParagraphs: ['Para'],
              ctaText: 'Go',
            },
          },
        ],
        usage: {
          input_tokens: 10,
          output_tokens: 10,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 0,
        },
      };

      anthropicMock = makeAnthropicMock([badResponse]);
      const module: TestingModule = await Test.createTestingModule({
        providers: [
          SlotFillerService,
          { provide: AnthropicProvider, useValue: anthropicMock },
          { provide: PrismaService, useValue: prismaMock },
        ],
      }).compile();
      service = module.get(SlotFillerService);

      const costTracker = new CostTracker(0.1);
      const bp = makeBrandProfile('minimal');

      await expect(
        service.generateSlots({
          brandProfile: bp,
          skeletonName: 'minimal',
          tokens: FIXTURE_TOKENS,
          costTracker,
        }),
      ).rejects.toThrow(ZodError);
    });

    it('throws TemplateBudgetExceeded when cumulative cost exceeds cap', async () => {
      // Provide a response with huge token counts to blow the budget
      const bigCostResponse = {
        content: [makeValidSlotsResponse().content[0]],
        usage: {
          input_tokens: 50_000,
          output_tokens: 50_000,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 0,
        },
      };

      anthropicMock = makeAnthropicMock([bigCostResponse]);
      const module: TestingModule = await Test.createTestingModule({
        providers: [
          SlotFillerService,
          { provide: AnthropicProvider, useValue: anthropicMock },
          { provide: PrismaService, useValue: prismaMock },
        ],
      }).compile();
      service = module.get(SlotFillerService);

      // Cap set to $0.001 so that any real cost exceeds it
      const tinyBudgetTracker = new CostTracker(0.001);
      const bp = makeBrandProfile('minimal');

      await expect(
        service.generateSlots({
          brandProfile: bp,
          skeletonName: 'minimal',
          tokens: FIXTURE_TOKENS,
          costTracker: tinyBudgetTracker,
        }),
      ).rejects.toThrow(TemplateBudgetExceeded);
    });
  });

  describe('cache stability', () => {
    it('identical inputs produce byte-identical system prompt payloads', async () => {
      // Capture the API call arguments for two identical inputs
      const calls: unknown[][] = [];

      const capturingMock = {
        getClient: () => ({
          messages: {
            create: jest.fn((args: unknown) => {
              calls.push([args]);
              return Promise.resolve(makeValidSlotsResponse());
            }),
          },
        }),
      };

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          SlotFillerService,
          { provide: AnthropicProvider, useValue: capturingMock },
          { provide: PrismaService, useValue: prismaMock },
        ],
      }).compile();
      const capturingService = module.get(SlotFillerService);

      const bp = makeBrandProfile('minimal');
      const costTracker1 = new CostTracker(1.0);
      const costTracker2 = new CostTracker(1.0);

      await capturingService.generateSlots({
        brandProfile: bp,
        skeletonName: 'minimal',
        tokens: FIXTURE_TOKENS,
        costTracker: costTracker1,
      });

      await capturingService.generateSlots({
        brandProfile: bp,
        skeletonName: 'minimal',
        tokens: FIXTURE_TOKENS,
        costTracker: costTracker2,
      });

      // Both calls should have identical system block text
      const args1 = calls[0][0] as Record<string, unknown>;
      const args2 = calls[1][0] as Record<string, unknown>;

      const system1 = JSON.stringify((args1['system'] as unknown[])[0]);
      const system2 = JSON.stringify((args2['system'] as unknown[])[0]);

      expect(system1).toBe(system2);
    });
  });

  describe('product facts enrichment', () => {
    it('includes product facts highlights in user message when available', async () => {
      const calls: unknown[] = [];
      const capturingMock = {
        getClient: () => ({
          messages: {
            create: jest.fn((args: unknown) => {
              calls.push(args);
              return Promise.resolve(makeValidSlotsResponse());
            }),
          },
        }),
      };

      prismaMock = makePrismaMock(true);
      const module: TestingModule = await Test.createTestingModule({
        providers: [
          SlotFillerService,
          { provide: AnthropicProvider, useValue: capturingMock },
          { provide: PrismaService, useValue: prismaMock },
        ],
      }).compile();
      const enrichedService = module.get(SlotFillerService);

      const bp = makeBrandProfile('minimal');
      const costTracker = new CostTracker(1.0);

      await enrichedService.generateSlots({
        brandProfile: bp,
        skeletonName: 'minimal',
        tokens: FIXTURE_TOKENS,
        costTracker,
      });

      // User message should contain product facts
      const args = calls[0] as Record<string, unknown>;
      const messages = args['messages'] as Array<{ role: string; content: string }>;
      const userContent = messages[0].content;

      expect(userContent).toContain('Product facts');
    });
  });
});
