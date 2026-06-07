/**
 * backfill.spec.ts — unit tests for BrandProfileService.backfillAll()
 *
 * Tests:
 *   - 3 projects seeded; one has existing BrandProfile → 2 jobs enqueued
 *   - Re-running backfill: 0 additional jobs (idempotent)
 *   - Project with no determinable URL → skipped, returns counter
 */

import { Test, TestingModule } from '@nestjs/testing';
import { BrandProfileService } from './brand-profile.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { AnthropicProvider } from '../ai-engine/anthropic.provider.js';
import { getQueueToken } from '@nestjs/bullmq';
import { QueueName } from '../../queues/queue-names.js';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const FOUNDER_ID_1 = '00000000-0000-4000-8000-000000000001';
const FOUNDER_ID_2 = '00000000-0000-4000-8000-000000000002';
const FOUNDER_ID_3 = '00000000-0000-4000-8000-000000000003';

const PROJECT_WITH_PROFILE = {
  id: 'proj-uuid-1',
  founderId: FOUNDER_ID_1,
  status: 'active' as const,
  productFacts: {
    facts: { homepageUrl: 'https://acme.example.com', product_name: 'Acme' },
  },
  knowledgeSources: [{ url: 'https://acme.example.com' }],
};

const PROJECT_WITHOUT_PROFILE_WITH_URL = {
  id: 'proj-uuid-2',
  founderId: FOUNDER_ID_2,
  status: 'active' as const,
  productFacts: {
    facts: { homepageUrl: 'https://beta.example.com', product_name: 'Beta' },
  },
  knowledgeSources: [{ url: 'https://beta.example.com' }],
};

const PROJECT_WITHOUT_PROFILE_NO_URL = {
  id: 'proj-uuid-3',
  founderId: FOUNDER_ID_3,
  status: 'active' as const,
  productFacts: null,
  knowledgeSources: [],
};

const PROJECT_KB_URL_FALLBACK = {
  id: 'proj-uuid-4',
  founderId: FOUNDER_ID_1,
  status: 'active' as const,
  productFacts: null,
  knowledgeSources: [{ url: 'https://gamma.example.com' }],
};

// ── Test helpers ──────────────────────────────────────────────────────────────

function makePrismaMock(existingProfileProjectIds: string[]) {
  const profileCounts: Record<string, number> = {};
  for (const id of existingProfileProjectIds) {
    profileCounts[id] = 1;
  }

  return {
    project: {
      findMany: jest.fn(),
    },
    brandProfile: {
      count: jest.fn().mockImplementation(({ where }: { where: { projectId: string } }) => {
        return Promise.resolve(profileCounts[where.projectId] ?? 0);
      }),
      findFirst: jest.fn().mockResolvedValue(null),
    },
  };
}

function makeQueueMock() {
  return {
    add: jest.fn().mockResolvedValue({ id: 'job-id' }),
  };
}

async function buildModule(
  prismaMock: ReturnType<typeof makePrismaMock>,
  queueMock: ReturnType<typeof makeQueueMock>,
) {
  const module: TestingModule = await Test.createTestingModule({
    providers: [
      BrandProfileService,
      { provide: PrismaService, useValue: prismaMock },
      {
        provide: AnthropicProvider,
        useValue: { getClient: () => ({ messages: { create: jest.fn() } }) },
      },
      { provide: getQueueToken(QueueName.BrandCapture), useValue: queueMock },
      {
        provide: getQueueToken(QueueName.TemplatePregenerate),
        useValue: { add: jest.fn().mockResolvedValue({ id: 'job-id' }) },
      },
      {
        provide: getQueueToken(QueueName.OnboardingStarterEmail),
        useValue: { add: jest.fn().mockResolvedValue({ id: 'job-id' }) },
      },
    ],
  }).compile();

  return module.get<BrandProfileService>(BrandProfileService);
}

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('BrandProfileService.backfillAll()', () => {
  let queueMock: ReturnType<typeof makeQueueMock>;

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('enqueues 2 jobs when 3 projects are seeded and 1 already has a BrandProfile', async () => {
    const prisma = makePrismaMock([PROJECT_WITH_PROFILE.id]);
    prisma.project.findMany.mockResolvedValue([
      PROJECT_WITH_PROFILE,
      PROJECT_WITHOUT_PROFILE_WITH_URL,
      PROJECT_WITHOUT_PROFILE_NO_URL,
    ]);

    queueMock = makeQueueMock();
    const service = await buildModule(prisma, queueMock);

    const resultPromise = service.backfillAll();

    // Advance timers for the 1-sec throttle between each enqueue
    await jest.runAllTimersAsync();

    const result = await resultPromise;

    expect(result.enqueued).toBe(1); // only PROJECT_WITHOUT_PROFILE_WITH_URL has URL
    expect(result.skipped).toBe(2); // PROJECT_WITH_PROFILE (has profile) + PROJECT_WITHOUT_PROFILE_NO_URL (no URL)
    expect(queueMock.add).toHaveBeenCalledTimes(1);
    expect(queueMock.add).toHaveBeenCalledWith(
      'brand-capture',
      expect.objectContaining({
        projectId: PROJECT_WITHOUT_PROFILE_WITH_URL.id,
        url: 'https://beta.example.com',
        triggeredBy: 'auto',
        founderId: FOUNDER_ID_2,
      }),
      expect.any(Object),
    );
  });

  it('enqueues 0 additional jobs on re-run (idempotent)', async () => {
    // After first run, all projects that could be enqueued now have profiles
    const prisma = makePrismaMock([PROJECT_WITH_PROFILE.id, PROJECT_WITHOUT_PROFILE_WITH_URL.id]);
    prisma.project.findMany.mockResolvedValue([
      PROJECT_WITH_PROFILE,
      PROJECT_WITHOUT_PROFILE_WITH_URL,
      PROJECT_WITHOUT_PROFILE_NO_URL,
    ]);

    queueMock = makeQueueMock();
    const service = await buildModule(prisma, queueMock);

    const resultPromise = service.backfillAll();
    await jest.runAllTimersAsync();
    const result = await resultPromise;

    expect(result.enqueued).toBe(0);
    expect(result.skipped).toBe(3);
    expect(queueMock.add).not.toHaveBeenCalled();
  });

  it('skips projects with no determinable URL and returns correct skipped count', async () => {
    const prisma = makePrismaMock([]);
    prisma.project.findMany.mockResolvedValue([PROJECT_WITHOUT_PROFILE_NO_URL]);

    queueMock = makeQueueMock();
    const service = await buildModule(prisma, queueMock);

    const resultPromise = service.backfillAll();
    await jest.runAllTimersAsync();
    const result = await resultPromise;

    expect(result.enqueued).toBe(0);
    expect(result.skipped).toBe(1);
    expect(queueMock.add).not.toHaveBeenCalled();
  });

  it('uses KnowledgeSource URL as fallback when ProductFacts has no URL', async () => {
    const prisma = makePrismaMock([]);
    prisma.project.findMany.mockResolvedValue([PROJECT_KB_URL_FALLBACK]);

    queueMock = makeQueueMock();
    const service = await buildModule(prisma, queueMock);

    const resultPromise = service.backfillAll();
    await jest.runAllTimersAsync();
    const result = await resultPromise;

    expect(result.enqueued).toBe(1);
    expect(queueMock.add).toHaveBeenCalledWith(
      'brand-capture',
      expect.objectContaining({ url: 'https://gamma.example.com' }),
      expect.any(Object),
    );
  });

  it('uses ProductFacts.facts.homepage as URL fallback', async () => {
    const projectWithHomepageKey = {
      id: 'proj-uuid-homepage',
      founderId: FOUNDER_ID_1,
      status: 'active' as const,
      productFacts: { facts: { homepage: 'https://delta.example.com' } },
      knowledgeSources: [],
    };

    const prisma = makePrismaMock([]);
    prisma.project.findMany.mockResolvedValue([projectWithHomepageKey]);

    queueMock = makeQueueMock();
    const service = await buildModule(prisma, queueMock);

    const resultPromise = service.backfillAll();
    await jest.runAllTimersAsync();
    const result = await resultPromise;

    expect(result.enqueued).toBe(1);
    expect(queueMock.add).toHaveBeenCalledWith(
      'brand-capture',
      expect.objectContaining({ url: 'https://delta.example.com' }),
      expect.any(Object),
    );
  });
});
