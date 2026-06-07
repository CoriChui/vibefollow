/**
 * OnboardingImportProcessor unit tests.
 * All external dependencies are mocked.
 * TZ=UTC set by jest.setup.cjs.
 */

process.env['JWT_SECRET'] = 'a'.repeat(40);
process.env['DATABASE_URL'] = 'postgresql://x:x@localhost/x';
process.env['ANTHROPIC_API_KEY'] = 'sk-ant-test';
process.env['OPENAI_API_KEY'] = 'sk-openai-test';
process.env['ENCRYPTION_KEY'] = 'a'.repeat(64);
process.env['NODE_ENV'] = 'test';

import { Test, TestingModule } from '@nestjs/testing';
import { OnboardingImportProcessor } from './onboarding-import.processor.js';
import { OnboardingImportService } from './onboarding-import.service.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { Job } from 'bullmq';
import type { CriticalPathResult } from './onboarding-import.service.js';
import type { OnboardingImportExtraction } from '@ai-revenue-manager/shared';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const HOMEPAGE_URL = 'https://acme.example.com';
const FOUNDER_ID = '00000000-0000-4000-8000-000000000099';

const VALID_EXTRACTION: OnboardingImportExtraction = {
  product_name: 'Acme',
  value_prop: 'Great',
  tariffs: [],
  features: [],
};

const VALID_CRITICAL_RESULT: CriticalPathResult = {
  extraction: VALID_EXTRACTION,
  homepageText: 'Homepage content',
  pricingText: 'Pricing content',
  crawledPages: [],
};

function makeJob(data: Record<string, unknown>): Job {
  return { data } as Job;
}

// ── Mock factories ────────────────────────────────────────────────────────────

function makeMockService() {
  return {
    importCriticalPath: jest.fn().mockResolvedValue(VALID_CRITICAL_RESULT),
    seedKnowledge: jest.fn().mockResolvedValue(undefined),
  };
}

function makeMockPrisma() {
  return {
    onboardingImport: {
      update: jest.fn().mockResolvedValue({}),
    },
  };
}

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('OnboardingImportProcessor', () => {
  let processor: OnboardingImportProcessor;
  let mockService: ReturnType<typeof makeMockService>;
  let mockPrisma: ReturnType<typeof makeMockPrisma>;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockService = makeMockService();
    mockPrisma = makeMockPrisma();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OnboardingImportProcessor,
        { provide: OnboardingImportService, useValue: mockService },
        { provide: PrismaService, useValue: mockPrisma },
      ],
    }).compile();

    processor = module.get<OnboardingImportProcessor>(OnboardingImportProcessor);
  });

  // ── happy path ────────────────────────────────────────────────────────────

  describe('happy path', () => {
    it('sets running → calls importCriticalPath → sets ready → calls seedKnowledge', async () => {
      const job = makeJob({
        projectId: PROJECT_ID,
        homepageUrl: HOMEPAGE_URL,
        founderId: FOUNDER_ID,
      });

      await processor.process(job);

      // First update: running
      expect(mockPrisma.onboardingImport.update).toHaveBeenNthCalledWith(1, {
        where: { projectId: PROJECT_ID },
        data: { status: 'running', errorMessage: null },
      });

      // importCriticalPath called with projectId + homepageUrl (no founderId)
      expect(mockService.importCriticalPath).toHaveBeenCalledWith(PROJECT_ID, HOMEPAGE_URL);

      // Second update: ready — set BEFORE seedKnowledge
      expect(mockPrisma.onboardingImport.update).toHaveBeenNthCalledWith(2, {
        where: { projectId: PROJECT_ID },
        data: { status: 'ready', errorMessage: null },
      });

      // seedKnowledge called with the critical path payload
      expect(mockService.seedKnowledge).toHaveBeenCalledWith(PROJECT_ID, VALID_CRITICAL_RESULT);

      expect(mockPrisma.onboardingImport.update).toHaveBeenCalledTimes(2);
    });

    it('ready is written BEFORE seedKnowledge resolves (ordering assertion)', async () => {
      // Capture the call order
      const callOrder: string[] = [];

      mockPrisma.onboardingImport.update.mockImplementation(
        ({ data }: { data: { status: string } }) => {
          callOrder.push(`status:${data.status}`);
          return Promise.resolve({});
        },
      );

      mockService.seedKnowledge.mockImplementation(() => {
        callOrder.push('seedKnowledge');
        return Promise.resolve();
      });

      const job = makeJob({
        projectId: PROJECT_ID,
        homepageUrl: HOMEPAGE_URL,
        founderId: FOUNDER_ID,
      });

      await processor.process(job);

      // ready must appear before seedKnowledge in the call order
      const readyIdx = callOrder.indexOf('status:ready');
      const seedIdx = callOrder.indexOf('seedKnowledge');
      expect(readyIdx).toBeGreaterThanOrEqual(0);
      expect(seedIdx).toBeGreaterThanOrEqual(0);
      expect(readyIdx).toBeLessThan(seedIdx);
    });

    it('seedKnowledge is called with the exact payload returned by importCriticalPath', async () => {
      const customPayload: CriticalPathResult = {
        extraction: { product_name: 'Custom', value_prop: 'v', tariffs: [], features: [] },
        homepageText: 'custom homepage',
        pricingText: undefined,
        crawledPages: [{ url: 'https://acme.example.com/features', markdown: 'features' }],
      };
      mockService.importCriticalPath.mockResolvedValueOnce(customPayload);

      const job = makeJob({
        projectId: PROJECT_ID,
        homepageUrl: HOMEPAGE_URL,
        founderId: FOUNDER_ID,
      });
      await processor.process(job);

      expect(mockService.seedKnowledge).toHaveBeenCalledWith(PROJECT_ID, customPayload);
    });
  });

  // ── seeding rejection after ready ────────────────────────────────────────

  describe('seedKnowledge rejection after ready', () => {
    it('status stays ready — processor resolves without flipping to failed', async () => {
      mockService.seedKnowledge.mockRejectedValueOnce(new Error('synthesis API down'));

      const job = makeJob({
        projectId: PROJECT_ID,
        homepageUrl: HOMEPAGE_URL,
        founderId: FOUNDER_ID,
      });

      // Must resolve — NOT reject
      await expect(processor.process(job)).resolves.toBeUndefined();

      // Status was set to ready and never changed after the seeding failure
      const updateCalls = mockPrisma.onboardingImport.update.mock.calls as Array<
        [{ data: { status: string } }]
      >;
      const statuses = updateCalls.map((c) => c[0].data.status);
      expect(statuses).toContain('ready');
      expect(statuses).not.toContain('failed');
    });

    it('ready is still written even when seedKnowledge later rejects', async () => {
      mockService.seedKnowledge.mockRejectedValueOnce(new Error('KB down'));

      const job = makeJob({
        projectId: PROJECT_ID,
        homepageUrl: HOMEPAGE_URL,
        founderId: FOUNDER_ID,
      });
      await processor.process(job);

      expect(mockPrisma.onboardingImport.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { status: 'ready', errorMessage: null } }),
      );
    });
  });

  // ── importCriticalPath throws ─────────────────────────────────────────────

  describe('importCriticalPath throws', () => {
    it('sets status failed with errorMessage and does NOT rethrow', async () => {
      mockService.importCriticalPath.mockRejectedValueOnce(new Error('URL returned HTTP 404'));
      const job = makeJob({
        projectId: PROJECT_ID,
        homepageUrl: HOMEPAGE_URL,
        founderId: FOUNDER_ID,
      });

      // Must resolve (not reject)
      await expect(processor.process(job)).resolves.toBeUndefined();

      // status set to failed with the error message
      const updateCalls = mockPrisma.onboardingImport.update.mock.calls as Array<
        [{ where: { projectId: string }; data: { status: string; errorMessage: string | null } }]
      >;
      const failedCall = updateCalls.find((c) => c[0].data.status === 'failed');
      expect(failedCall).toBeDefined();
      expect(failedCall![0].data.errorMessage).toBe('URL returned HTTP 404');
    });

    it('does NOT call seedKnowledge when critical path fails', async () => {
      mockService.importCriticalPath.mockRejectedValueOnce(new Error('extraction failed'));

      const job = makeJob({
        projectId: PROJECT_ID,
        homepageUrl: HOMEPAGE_URL,
        founderId: FOUNDER_ID,
      });
      await processor.process(job);

      expect(mockService.seedKnowledge).not.toHaveBeenCalled();
    });

    it('does NOT set ready when critical path fails', async () => {
      mockService.importCriticalPath.mockRejectedValueOnce(new Error('extraction failed'));

      const job = makeJob({
        projectId: PROJECT_ID,
        homepageUrl: HOMEPAGE_URL,
        founderId: FOUNDER_ID,
      });
      await processor.process(job);

      const updateCalls = mockPrisma.onboardingImport.update.mock.calls as Array<
        [{ data: { status: string } }]
      >;
      const statuses = updateCalls.map((c) => c[0].data.status);
      expect(statuses).not.toContain('ready');
      expect(statuses).toContain('failed');
    });
  });

  // ── failure-path status write itself rejecting ────────────────────────────

  describe('status write failure', () => {
    it('resolves even when the failed-status prisma write rejects', async () => {
      mockService.importCriticalPath.mockRejectedValueOnce(new Error('fetch failed'));
      // First update (running) succeeds; second update (failed) throws
      mockPrisma.onboardingImport.update
        .mockResolvedValueOnce({})
        .mockRejectedValueOnce(new Error('DB is down'));

      const job = makeJob({
        projectId: PROJECT_ID,
        homepageUrl: HOMEPAGE_URL,
        founderId: FOUNDER_ID,
      });

      // processor must still resolve — never let a status-write crash the job
      await expect(processor.process(job)).resolves.toBeUndefined();
    });
  });
});
