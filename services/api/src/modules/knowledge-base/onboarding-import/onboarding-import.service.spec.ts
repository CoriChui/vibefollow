/**
 * OnboardingImportService unit tests.
 * All external dependencies are mocked.
 * TZ=UTC set by jest.setup.cjs.
 */

// Set env before imports.
process.env['JWT_SECRET'] = 'a'.repeat(40);
process.env['DATABASE_URL'] = 'postgresql://x:x@localhost/x';
process.env['ANTHROPIC_API_KEY'] = 'sk-ant-test';
process.env['OPENAI_API_KEY'] = 'sk-openai-test';
process.env['ENCRYPTION_KEY'] = 'a'.repeat(64);
process.env['NODE_ENV'] = 'test';

import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { OnboardingImportService } from './onboarding-import.service.js';
import type { CriticalPathResult } from './onboarding-import.service.js';
import { QueueName } from '../../../queues/queue-names.js';
import type { HomepagePricingFetcher } from './homepage-pricing.fetcher.js';
import type { ClaudeExtractionClient } from './claude-extraction.client.js';
import type { KnowledgeBaseService } from '../knowledge-base.service.js';
import type { PrismaService } from '../../../database/prisma.service.js';
import type { BrandProfileService } from '../../brand-profile/brand-profile.service.js';
import type { FounderProfileSynthesisService } from '../synthesis/founder-profile.service.js';
import type { OnboardingImportExtraction } from '@ai-revenue-manager/shared';

// ── Fixture data ──────────────────────────────────────────────────────────────

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const FOUNDER_ID = '00000000-0000-4000-8000-000000000099';
const HOMEPAGE_URL = 'https://acme.example.com';

const VALID_EXTRACTION: OnboardingImportExtraction = {
  product_name: 'Acme SaaS',
  value_prop: 'Automate your revenue',
  tariffs: [{ name: 'Starter', price: '$9/mo', summary: 'Small teams' }],
  features: [{ name: 'Auto emails', summary: 'Send emails automatically' }],
};

// ── Mock factories ────────────────────────────────────────────────────────────

function makeMockFetcher(): jest.Mocked<HomepagePricingFetcher> {
  return {
    fetchCore: jest.fn().mockResolvedValue({
      homepageText: 'Homepage content',
      pricingText: 'Pricing content',
    }),
    crawlInner: jest.fn().mockResolvedValue([]),
    fetch: jest.fn().mockResolvedValue({
      homepageText: 'Homepage content',
      pricingText: 'Pricing content',
      crawledPages: [],
    }),
  } as unknown as jest.Mocked<HomepagePricingFetcher>;
}

function makeMockExtractor(): jest.Mocked<ClaudeExtractionClient> {
  return {
    extract: jest.fn().mockResolvedValue(VALID_EXTRACTION),
  } as unknown as jest.Mocked<ClaudeExtractionClient>;
}

function makeMockKb(): jest.Mocked<KnowledgeBaseService> {
  return {
    runIngest: jest.fn().mockResolvedValue(undefined),
    addText: jest.fn().mockResolvedValue({ id: 'text-source-id' }),
  } as unknown as jest.Mocked<KnowledgeBaseService>;
}

function makeMockPrisma() {
  const sources: Map<string, { id: string; projectId: string; status: string; url: string }> =
    new Map();
  let idCounter = 0;

  return {
    productFacts: {
      upsert: jest
        .fn()
        .mockImplementation(
          ({ create }: { create: { projectId: string; facts: unknown; lastEditedAt: Date } }) => {
            return Promise.resolve({
              id: 'product-facts-id',
              projectId: create.projectId,
              facts: create.facts,
              lastEditedAt: create.lastEditedAt,
            });
          },
        ),
    },
    knowledgeSource: {
      create: jest.fn().mockImplementation(
        ({
          data,
        }: {
          data: {
            projectId: string;
            type: string;
            status: string;
            url: string;
            title: string;
          };
        }) => {
          const id = `source-${++idCounter}`;
          const row = { id, projectId: data.projectId, status: data.status, url: data.url };
          sources.set(id, row);
          return Promise.resolve(row);
        },
      ),
    },
    onboardingImport: {
      findUnique: jest.fn().mockResolvedValue({
        projectId: PROJECT_ID,
        homepageUrl: HOMEPAGE_URL,
        status: 'running',
        errorMessage: null,
        updatedAt: new Date(),
      }),
      upsert: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
    },
    _sources: sources,
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('OnboardingImportService', () => {
  let service: OnboardingImportService;
  let mockFetcher: jest.Mocked<HomepagePricingFetcher>;
  let mockExtractor: jest.Mocked<ClaudeExtractionClient>;
  let mockKb: jest.Mocked<KnowledgeBaseService>;
  let mockPrisma: ReturnType<typeof makeMockPrisma>;
  let mockBrandProfile: jest.Mocked<Pick<BrandProfileService, 'enqueueCaptureIfNeeded'>> | null;
  let mockQueue: { add: jest.Mock };

  function buildService(brandProfile: typeof mockBrandProfile = null) {
    return Test.createTestingModule({
      providers: [
        OnboardingImportService,
        { provide: 'HomepagePricingFetcher', useValue: mockFetcher },
        { provide: 'ClaudeExtractionClient', useValue: mockExtractor },
        { provide: 'KnowledgeBaseService', useValue: mockKb },
        { provide: 'PrismaService', useValue: mockPrisma },
        { provide: getQueueToken(QueueName.OnboardingImport), useValue: mockQueue },
      ],
    })
      .overrideProvider(OnboardingImportService)
      .useFactory({
        factory: () =>
          new OnboardingImportService(
            mockPrisma as unknown as PrismaService,
            mockFetcher,
            mockExtractor,
            mockKb,
            // Synthesis is best-effort and isn't what these tests exercise;
            // null-out the model call so it never runs.
            {
              synthesize: jest.fn().mockResolvedValue(null),
            } as unknown as FounderProfileSynthesisService,
            brandProfile as unknown as BrandProfileService,
            mockQueue as unknown as import('bullmq').Queue,
          ),
      })
      .compile();
  }

  beforeEach(async () => {
    mockFetcher = makeMockFetcher();
    mockExtractor = makeMockExtractor();
    mockKb = makeMockKb();
    mockPrisma = makeMockPrisma();
    mockBrandProfile = null;
    mockQueue = { add: jest.fn().mockResolvedValue({ id: 'job-1' }) };

    const module: TestingModule = await buildService(null);
    service = module.get(OnboardingImportService);
  });

  // ── importCriticalPath ──────────────────────────────────────────────────────

  describe('importCriticalPath()', () => {
    it('returns extraction and crawledPages on success', async () => {
      const result = await service.importCriticalPath(PROJECT_ID, HOMEPAGE_URL);

      expect(result.extraction).toEqual(VALID_EXTRACTION);
      expect(result.homepageText).toBe('Homepage content');
      expect(result.pricingText).toBe('Pricing content');
      expect(result.crawledPages).toEqual([]);
    });

    it('calls fetchCore first, then runs extraction and crawlInner concurrently', async () => {
      // Deferred-promise test: both extraction and crawlInner are started
      // before either resolves.
      let extractResolve!: (v: OnboardingImportExtraction) => void;
      let crawlResolve!: (v: []) => void;
      const callOrder: string[] = [];

      mockExtractor.extract.mockImplementation(() => {
        callOrder.push('extract-started');
        return new Promise<OnboardingImportExtraction>((resolve) => {
          extractResolve = resolve;
        });
      });
      mockFetcher.crawlInner.mockImplementation(() => {
        callOrder.push('crawl-started');
        return new Promise<[]>((resolve) => {
          crawlResolve = resolve;
        });
      });

      // Start the critical path but don't await yet
      const promise = service.importCriticalPath(PROJECT_ID, HOMEPAGE_URL);

      // Yield to the microtask queue so both concurrent calls are initiated
      await Promise.resolve();
      await Promise.resolve();

      // Both should have started before either resolved
      expect(callOrder).toContain('extract-started');
      expect(callOrder).toContain('crawl-started');

      // Now resolve both to let the test finish
      extractResolve(VALID_EXTRACTION);
      crawlResolve([]);
      await promise;
    });

    it('persists ProductFacts after extraction (upsert with lastEditedAt)', async () => {
      await service.importCriticalPath(PROJECT_ID, HOMEPAGE_URL);

      const upsertCall = mockPrisma.productFacts.upsert.mock.calls[0] as [
        { create: { lastEditedAt: Date } },
      ];
      const lastEditedAt = upsertCall[0].create.lastEditedAt;
      expect(lastEditedAt).toBeInstanceOf(Date);
      const nowMs = Date.now();
      expect(Math.abs(nowMs - lastEditedAt.getTime())).toBeLessThan(5000);
    });

    it('crawl rejection → extraction result still returned, crawledPages = []', async () => {
      mockFetcher.crawlInner.mockRejectedValueOnce(new Error('crawl DNS failed'));

      const result = await service.importCriticalPath(PROJECT_ID, HOMEPAGE_URL);

      expect(result.extraction).toEqual(VALID_EXTRACTION);
      expect(result.crawledPages).toEqual([]);
      // ProductFacts should still be persisted
      expect(mockPrisma.productFacts.upsert).toHaveBeenCalledTimes(1);
    });

    it('extraction rejection → throws (critical path failure)', async () => {
      mockExtractor.extract.mockRejectedValueOnce(new Error('EXTRACTION_FAILED'));

      await expect(service.importCriticalPath(PROJECT_ID, HOMEPAGE_URL)).rejects.toThrow(
        'EXTRACTION_FAILED',
      );
    });

    it('fetchCore (homepage) rejection → throws (hard requirement)', async () => {
      mockFetcher.fetchCore.mockRejectedValueOnce(new Error('DNS failed'));

      await expect(service.importCriticalPath(PROJECT_ID, HOMEPAGE_URL)).rejects.toThrow(
        'DNS failed',
      );
    });
  });

  // ── seedKnowledge ───────────────────────────────────────────────────────────

  describe('seedKnowledge()', () => {
    const makeCriticalPayload = (overrides?: Partial<CriticalPathResult>): CriticalPathResult => ({
      extraction: VALID_EXTRACTION,
      homepageText: 'Homepage content',
      pricingText: 'Pricing content',
      crawledPages: [],
      ...overrides,
    });

    it('seeds homepage and pricing sources (KnowledgeSources with status auto_imported)', async () => {
      await service.seedKnowledge(PROJECT_ID, makeCriticalPayload());

      const createCalls = mockPrisma.knowledgeSource.create.mock.calls as Array<
        [{ data: { status: string } }]
      >;
      expect(createCalls.length).toBeGreaterThanOrEqual(1);
      for (const [call] of createCalls) {
        expect(call.data.status).toBe('auto_imported');
      }
    });

    it('seeds only homepage source when pricingText is undefined', async () => {
      await service.seedKnowledge(PROJECT_ID, makeCriticalPayload({ pricingText: undefined }));

      // Only homepage seeded (no pricing create call)
      expect(mockPrisma.knowledgeSource.create).toHaveBeenCalledTimes(1);
    });

    it('seeds inner pages when crawledPages is non-empty', async () => {
      const crawledPages = [
        { url: 'https://acme.example.com/features', markdown: 'Features content' },
        { url: 'https://acme.example.com/about', markdown: 'About content' },
      ];

      await service.seedKnowledge(PROJECT_ID, makeCriticalPayload({ crawledPages }));

      // homepage + pricing + 2 inner pages = 4 creates
      expect(mockPrisma.knowledgeSource.create).toHaveBeenCalledTimes(4);
    });

    it('calls KnowledgeBaseService.runIngest for each seeded source', async () => {
      await service.seedKnowledge(PROJECT_ID, makeCriticalPayload());

      // homepage + pricing = 2 sources → 2 runIngest calls
      expect(mockKb.runIngest).toHaveBeenCalledTimes(2);
    });

    it('resolves even when an inner page create throws (non-fatal per-page failure)', async () => {
      const crawledPages = [
        { url: 'https://acme.example.com/features', markdown: 'Features content' },
      ];
      mockPrisma.knowledgeSource.create
        .mockResolvedValueOnce({ id: 'src-homepage', status: 'auto_imported' }) // homepage ok
        .mockResolvedValueOnce({ id: 'src-pricing', status: 'auto_imported' }) // pricing ok
        .mockRejectedValueOnce(new Error('DB constraint')); // features page fails

      // Should not throw
      await expect(
        service.seedKnowledge(PROJECT_ID, makeCriticalPayload({ crawledPages })),
      ).resolves.toBeUndefined();
    });

    it('logs one error when every seeding step fails (empty KB after import)', async () => {
      // All source creates reject; synthesis mock already returns null → zero sources.
      mockPrisma.knowledgeSource.create.mockRejectedValue(new Error('DB down'));
      const errorSpy = jest.spyOn(service['logger'], 'error').mockImplementation(() => undefined);

      await expect(
        service.seedKnowledge(PROJECT_ID, makeCriticalPayload()),
      ).resolves.toBeUndefined();

      expect(errorSpy).toHaveBeenCalledWith(
        { projectId: PROJECT_ID },
        'all seeding steps failed — KB is empty after import',
      );
    });
  });

  // ── brand capture hook — now fires from startImport, NOT importCriticalPath ──

  describe('first-activation brand capture hook (startImport path)', () => {
    it('importCriticalPath does NOT call enqueueCaptureIfNeeded', async () => {
      mockBrandProfile = {
        enqueueCaptureIfNeeded: jest.fn().mockResolvedValue(true),
      };

      const module = await buildService(mockBrandProfile);
      const svc = module.get(OnboardingImportService);

      await svc.importCriticalPath(PROJECT_ID, HOMEPAGE_URL);
      await Promise.resolve();

      expect(mockBrandProfile.enqueueCaptureIfNeeded).not.toHaveBeenCalled();
    });

    it('startImport calls enqueueCaptureIfNeeded when BrandProfileService is injected and founderId is provided', async () => {
      mockBrandProfile = {
        enqueueCaptureIfNeeded: jest.fn().mockResolvedValue(true),
      };

      const module = await buildService(mockBrandProfile);
      const svc = module.get(OnboardingImportService);

      mockPrisma.onboardingImport.findUnique.mockResolvedValueOnce(null);
      await svc.startImport(PROJECT_ID, HOMEPAGE_URL, FOUNDER_ID);

      // Fire-and-forget — give microtasks a chance to settle
      await Promise.resolve();

      expect(mockBrandProfile.enqueueCaptureIfNeeded).toHaveBeenCalledWith(
        PROJECT_ID,
        HOMEPAGE_URL,
        FOUNDER_ID,
      );
    });

    it('startImport does NOT call enqueueCaptureIfNeeded when no BrandProfileService is injected (null)', async () => {
      // service built with brandProfile=null in beforeEach
      mockPrisma.onboardingImport.findUnique.mockResolvedValueOnce(null);
      const result = await service.startImport(PROJECT_ID, HOMEPAGE_URL, FOUNDER_ID);
      // No throw — idempotent, just no brand capture enqueue
      expect(result).toEqual({ status: 'queued' });
    });

    it('startImport does NOT call enqueueCaptureIfNeeded on idempotent return (fresh queued row)', async () => {
      mockBrandProfile = {
        enqueueCaptureIfNeeded: jest.fn().mockResolvedValue(true),
      };

      const module = await buildService(mockBrandProfile);
      const svc = module.get(OnboardingImportService);

      // Fresh queued row → early return, no enqueue at all
      mockPrisma.onboardingImport.findUnique.mockResolvedValueOnce({
        projectId: PROJECT_ID,
        status: 'queued',
        homepageUrl: HOMEPAGE_URL,
        errorMessage: null,
        updatedAt: new Date(),
      });

      await svc.startImport(PROJECT_ID, HOMEPAGE_URL, FOUNDER_ID);
      await Promise.resolve();

      expect(mockBrandProfile.enqueueCaptureIfNeeded).not.toHaveBeenCalled();
    });

    it('startImport does NOT call enqueueCaptureIfNeeded on idempotent return (fresh running row)', async () => {
      mockBrandProfile = {
        enqueueCaptureIfNeeded: jest.fn().mockResolvedValue(true),
      };

      const module = await buildService(mockBrandProfile);
      const svc = module.get(OnboardingImportService);

      // Fresh running row → early return, no enqueue at all
      mockPrisma.onboardingImport.findUnique.mockResolvedValueOnce({
        projectId: PROJECT_ID,
        status: 'running',
        homepageUrl: HOMEPAGE_URL,
        errorMessage: null,
        updatedAt: new Date(),
      });

      await svc.startImport(PROJECT_ID, HOMEPAGE_URL, FOUNDER_ID);
      await Promise.resolve();

      expect(mockBrandProfile.enqueueCaptureIfNeeded).not.toHaveBeenCalled();
    });
  });

  // ── updateProductFacts ──────────────────────────────────────────────────────

  describe('updateProductFacts()', () => {
    const dto = {
      product_name: 'Acme Updated',
      value_prop: 'Updated value prop',
      tariffs: [{ name: 'Pro', price: '$29/mo', summary: 'For power users' }],
      features: [{ name: 'Analytics', summary: 'Deep insights' }],
    };

    it('upserts ProductFacts row with lastEditedAt', async () => {
      mockPrisma.productFacts.upsert.mockResolvedValueOnce({
        id: 'facts-id',
        projectId: PROJECT_ID,
        facts: dto,
        lastEditedAt: new Date(),
      });

      await service.updateProductFacts(PROJECT_ID, dto);

      expect(mockPrisma.productFacts.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { projectId: PROJECT_ID },
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          update: expect.objectContaining({ facts: dto }),
        }),
      );
    });

    it('calls KnowledgeBaseService.addText to re-seed a derived KB chunk', async () => {
      mockPrisma.productFacts.upsert.mockResolvedValueOnce({
        id: 'facts-id',
        projectId: PROJECT_ID,
        facts: dto,
        lastEditedAt: new Date(),
      });

      await service.updateProductFacts(PROJECT_ID, dto);

      expect(mockKb.addText).toHaveBeenCalledWith(
        PROJECT_ID,
        expect.stringContaining('Acme Updated'),
        expect.stringContaining('Updated value prop'),
      );
    });
  });

  // ── startImport ─────────────────────────────────────────────────────────────

  describe('startImport()', () => {
    it('upserts to queued, enqueues job, returns { status: queued } when no existing row', async () => {
      mockPrisma.onboardingImport.findUnique.mockResolvedValueOnce(null);

      const result = await service.startImport(PROJECT_ID, HOMEPAGE_URL, FOUNDER_ID);

      expect(mockPrisma.onboardingImport.upsert).toHaveBeenCalledWith({
        where: { projectId: PROJECT_ID },
        create: {
          projectId: PROJECT_ID,
          homepageUrl: HOMEPAGE_URL,
          status: 'queued',
          errorMessage: null,
        },
        update: { homepageUrl: HOMEPAGE_URL, status: 'queued', errorMessage: null },
      });

      expect(mockQueue.add).toHaveBeenCalledTimes(1);
      expect(result).toEqual({ status: 'queued' });
    });

    it('passes jobId dedup options (jobId, removeOnComplete/Fail, attempts) to add()', async () => {
      mockPrisma.onboardingImport.findUnique.mockResolvedValueOnce(null);

      await service.startImport(PROJECT_ID, HOMEPAGE_URL, FOUNDER_ID);

      expect(mockQueue.add).toHaveBeenCalledWith(
        'onboarding-auto-import',
        { projectId: PROJECT_ID, homepageUrl: HOMEPAGE_URL, founderId: FOUNDER_ID },
        {
          attempts: 1,
          jobId: PROJECT_ID,
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    });

    it('sets the row to failed and rethrows when add() rejects (no stuck-queued deadlock)', async () => {
      mockPrisma.onboardingImport.findUnique.mockResolvedValueOnce(null);
      mockQueue.add.mockRejectedValueOnce(new Error('redis unavailable'));

      await expect(service.startImport(PROJECT_ID, HOMEPAGE_URL, FOUNDER_ID)).rejects.toThrow(
        'redis unavailable',
      );

      // Best-effort failure write so the guard does not block the founder's resubmit.
      expect(mockPrisma.onboardingImport.update).toHaveBeenCalledWith({
        where: { projectId: PROJECT_ID },
        data: {
          status: 'failed',
          errorMessage: 'Could not start the import — please try again.',
        },
      });
    });

    it('returns existing status and does NOT enqueue when row is queued (fresh)', async () => {
      mockPrisma.onboardingImport.findUnique.mockResolvedValueOnce({
        projectId: PROJECT_ID,
        status: 'queued',
        homepageUrl: HOMEPAGE_URL,
        errorMessage: null,
        updatedAt: new Date(),
      });

      const result = await service.startImport(PROJECT_ID, HOMEPAGE_URL, FOUNDER_ID);

      expect(mockQueue.add).not.toHaveBeenCalled();
      expect(mockPrisma.onboardingImport.upsert).not.toHaveBeenCalled();
      expect(result).toEqual({ status: 'queued' });
    });

    it('returns existing status and does NOT enqueue when row is running (fresh)', async () => {
      mockPrisma.onboardingImport.findUnique.mockResolvedValueOnce({
        projectId: PROJECT_ID,
        status: 'running',
        homepageUrl: HOMEPAGE_URL,
        errorMessage: null,
        updatedAt: new Date(),
      });

      const result = await service.startImport(PROJECT_ID, HOMEPAGE_URL, FOUNDER_ID);

      expect(mockQueue.add).not.toHaveBeenCalled();
      expect(result).toEqual({ status: 'running' });
    });

    it('re-enqueues when a running row is stale (updatedAt 11 minutes old)', async () => {
      mockPrisma.onboardingImport.findUnique.mockResolvedValueOnce({
        projectId: PROJECT_ID,
        status: 'running',
        homepageUrl: HOMEPAGE_URL,
        errorMessage: null,
        updatedAt: new Date(Date.now() - 11 * 60_000),
      });

      const result = await service.startImport(PROJECT_ID, HOMEPAGE_URL, FOUNDER_ID);

      expect(mockPrisma.onboardingImport.upsert).toHaveBeenCalled();
      expect(mockQueue.add).toHaveBeenCalledTimes(1);
      expect(result).toEqual({ status: 'queued' });
    });

    it('re-upserts to queued and enqueues when existing row is failed', async () => {
      mockPrisma.onboardingImport.findUnique.mockResolvedValueOnce({
        projectId: PROJECT_ID,
        status: 'failed',
        homepageUrl: HOMEPAGE_URL,
        errorMessage: 'URL returned HTTP 404',
      });

      const result = await service.startImport(PROJECT_ID, HOMEPAGE_URL, FOUNDER_ID);

      expect(mockPrisma.onboardingImport.upsert).toHaveBeenCalled();
      expect(mockQueue.add).toHaveBeenCalledTimes(1);
      expect(result).toEqual({ status: 'queued' });
    });

    it('re-upserts to queued and enqueues when existing row is ready', async () => {
      mockPrisma.onboardingImport.findUnique.mockResolvedValueOnce({
        projectId: PROJECT_ID,
        status: 'ready',
        homepageUrl: HOMEPAGE_URL,
        errorMessage: null,
      });

      const result = await service.startImport(PROJECT_ID, HOMEPAGE_URL, FOUNDER_ID);

      expect(mockPrisma.onboardingImport.upsert).toHaveBeenCalled();
      expect(mockQueue.add).toHaveBeenCalledTimes(1);
      expect(result).toEqual({ status: 'queued' });
    });
  });

  // ── getImportStatus ─────────────────────────────────────────────────────────

  describe('getImportStatus()', () => {
    it('returns { status: none } when no row exists', async () => {
      mockPrisma.onboardingImport.findUnique.mockResolvedValueOnce(null);

      const result = await service.getImportStatus(PROJECT_ID);

      expect(result).toEqual({ status: 'none' });
    });

    it('returns { status } without errorMessage when row has no errorMessage', async () => {
      mockPrisma.onboardingImport.findUnique.mockResolvedValueOnce({
        projectId: PROJECT_ID,
        status: 'ready',
        homepageUrl: HOMEPAGE_URL,
        errorMessage: null,
      });

      const result = await service.getImportStatus(PROJECT_ID);

      expect(result).toEqual({ status: 'ready' });
      expect(result).not.toHaveProperty('errorMessage');
    });

    it('returns { status, errorMessage } when row has an errorMessage', async () => {
      mockPrisma.onboardingImport.findUnique.mockResolvedValueOnce({
        projectId: PROJECT_ID,
        status: 'failed',
        homepageUrl: HOMEPAGE_URL,
        errorMessage: 'URL returned HTTP 404',
      });

      const result = await service.getImportStatus(PROJECT_ID);

      expect(result).toEqual({ status: 'failed', errorMessage: 'URL returned HTTP 404' });
    });
  });
});
