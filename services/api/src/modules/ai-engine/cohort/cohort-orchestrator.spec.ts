/**
 * CohortOrchestratorService unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * Scope: verify that `processBatch` threads `input.project.homepageUrl`
 * through to `CohortDraftGeneratorService.generate` so the CTA ground-truth
 * guard actually fires at generation time.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../../../database/prisma.service.js';
import {
  CohortOrchestratorService,
  type CohortProcessInput,
} from './cohort-orchestrator.service.js';
import { CohortCacheService } from './cohort-cache.service.js';
import {
  CohortDraftGeneratorService,
  type CohortDraftGenInput,
} from './cohort-draft-generator.service.js';
import { HaikuOpenerGeneratorService } from './haiku-opener-generator.service.js';
import type { TrackedUser } from '@prisma/client';

// ── Mock @ai-revenue-manager/shared parseEnv ─────────────────────────────────
jest.mock('@ai-revenue-manager/shared', () => {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
  const actual = jest.requireActual('@ai-revenue-manager/shared');
  // eslint-disable-next-line @typescript-eslint/no-unsafe-return
  return {
    ...actual,
    parseEnv: jest.fn().mockReturnValue({
      ANTHROPIC_CHAT_MODEL: 'claude-haiku-4-5',
      DRAFT_CONFIDENCE_ESCALATION_THRESHOLD: 0.5,
    }),
  };
});

// ── Fixtures ──────────────────────────────────────────────────────────────────

const NOW = new Date('2025-01-15T10:00:00.000Z');
const PROJECT_ID = 'proj-test-1';

function makeTrackedUser(overrides: Partial<TrackedUser> = {}): TrackedUser {
  return {
    id: 'user-1',
    projectId: PROJECT_ID,
    externalId: 'ext-1',
    email: 'alice@example.com',
    name: 'Alice',
    planName: 'pro',
    traits: {},
    lifecycleStage: 'active',
    engagementScore: 0.7,
    suppressedAt: null,
    suppressionReason: null,
    createdAt: new Date('2025-01-01T00:00:00.000Z'),
    updatedAt: new Date('2025-01-14T00:00:00.000Z'),
    ...overrides,
  } as unknown as TrackedUser;
}

function makeCohortRow() {
  return {
    id: 'cohort-1',
    projectId: PROJECT_ID,
    triggerRule: 'welcome',
    signature: 'sig-abc',
    subjectTemplate: 'Hello {{first_name}}',
    bodyHtmlTemplate: '<p>Welcome</p>',
    bodyTextTemplate: 'Welcome',
    ctaText: 'Get started',
    ctaUrl: 'https://acme.io/start',
    reasoning: 'Welcome cohort.',
    confidence: 0.9,
    retrievedChunks: [],
    llmInputTokens: 100,
    llmCachedInputTokens: 0,
    llmCacheCreationTokens: 0,
    llmOutputTokens: 50,
    llmCostMicroUsd: 5,
    llmModel: 'claude-sonnet-4-5',
    createdAt: NOW,
    updatedAt: NOW,
    expiresAt: new Date('2025-01-16T10:00:00.000Z'),
    prompt: {},
  };
}

// ── Mocks ─────────────────────────────────────────────────────────────────────

function makePrismaMock() {
  const cohortRow = makeCohortRow();
  return {
    cohortDraft: {
      findFirst: jest.fn().mockResolvedValue(null), // no cache hit → forces generate
      upsert: jest.fn().mockResolvedValue(cohortRow),
      findUnique: jest.fn().mockResolvedValue(cohortRow),
      findUniqueOrThrow: jest.fn().mockResolvedValue(cohortRow),
    },
    draft: {
      create: jest.fn().mockResolvedValue({ id: 'draft-1' }),
    },
    setting: {
      findUnique: jest.fn().mockResolvedValue({
        deadlineHours: 3,
        quietHoursStart: 22,
        quietHoursEnd: 8,
        voiceInstructions: null,
        draftGenerationStrategy: 'cohort_only',
      }),
    },
    event: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
    $queryRawUnsafe: jest.fn().mockResolvedValue([{}]), // advisory lock
  };
}

function makeCacheMock() {
  return {
    findFresh: jest.fn().mockResolvedValue(null), // always miss → calls generator
    withSignatureLock: jest
      .fn()
      .mockImplementation(
        async (
          _projectId: string,
          _rule: string,
          _sig: string,
          fn: () => Promise<{ id: string; cacheHit: boolean }>,
        ) => fn(),
      ),
    upsert: jest.fn().mockResolvedValue(makeCohortRow()),
  };
}

function makeGeneratorMock() {
  return {
    generate: jest.fn().mockResolvedValue({
      parsed: {
        subject_template: 'Hello {{first_name}}',
        body_html_template: '<p>Welcome</p>',
        body_text_template: 'Welcome',
        cta_text: 'Get started',
        cta_url: 'https://acme.io/start',
        reasoning: 'Welcome cohort.',
        confidence: 0.9,
      },
      retrievedChunks: [],
      usage: {
        inputTokens: 100,
        cacheReadInputTokens: 0,
        cacheCreationInputTokens: 0,
        outputTokens: 50,
        costMicroUsd: 5,
        model: 'claude-sonnet-4-5',
      },
    }),
  };
}

function makeOpenerGeneratorMock() {
  return {
    generate: jest.fn().mockResolvedValue({
      text: 'Great to have you!',
      usage: {
        costMicroUsd: 1,
        inputTokens: 10,
        outputTokens: 5,
        cacheReadInputTokens: 0,
        cacheCreationInputTokens: 0,
      },
      audit: { prompt: '', completion: '', confidence: null },
    }),
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('CohortOrchestratorService — homepageUrl threading', () => {
  let orchestrator: CohortOrchestratorService;
  let prisma: ReturnType<typeof makePrismaMock>;
  let cache: ReturnType<typeof makeCacheMock>;
  let generator: ReturnType<typeof makeGeneratorMock>;

  beforeEach(async () => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
    jest.clearAllMocks();

    prisma = makePrismaMock();
    cache = makeCacheMock();
    generator = makeGeneratorMock();
    const openerGenerator = makeOpenerGeneratorMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CohortOrchestratorService,
        { provide: PrismaService, useValue: prisma },
        { provide: CohortCacheService, useValue: cache },
        { provide: CohortDraftGeneratorService, useValue: generator },
        { provide: HaikuOpenerGeneratorService, useValue: openerGenerator },
      ],
    }).compile();

    orchestrator = module.get<CohortOrchestratorService>(CohortOrchestratorService);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('passes homepageUrl to generator.generate when provided in CohortProcessInput.project', async () => {
    const input: CohortProcessInput = {
      projectId: PROJECT_ID,
      triggerRule: 'welcome',
      users: [makeTrackedUser()],
      project: {
        id: PROJECT_ID,
        name: 'Acme',
        productFactsBlob: 'Our product does X.',
        timezone: 'UTC',
        voiceInstructions: null,
        homepageUrl: 'https://acme.io',
      },
      strategy: 'cohort_only',
    };

    await orchestrator.processBatch(input);

    expect(generator.generate).toHaveBeenCalledTimes(1);
    const [generateArg] = generator.generate.mock.calls[0] as [CohortDraftGenInput];
    expect(generateArg.project.homepageUrl).toBe('https://acme.io');
  });

  it('passes null homepageUrl to generator.generate when omitted from CohortProcessInput.project', async () => {
    const input: CohortProcessInput = {
      projectId: PROJECT_ID,
      triggerRule: 'welcome',
      users: [makeTrackedUser()],
      project: {
        id: PROJECT_ID,
        name: 'Acme',
        productFactsBlob: 'Our product does X.',
        timezone: 'UTC',
        voiceInstructions: null,
        // homepageUrl intentionally absent
      },
      strategy: 'cohort_only',
    };

    await orchestrator.processBatch(input);

    expect(generator.generate).toHaveBeenCalledTimes(1);
    const [generateArg] = generator.generate.mock.calls[0] as [CohortDraftGenInput];
    expect(generateArg.project.homepageUrl).toBeNull();
  });
});
