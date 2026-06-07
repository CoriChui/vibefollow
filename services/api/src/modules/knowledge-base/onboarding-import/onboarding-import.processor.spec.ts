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

// ── Fixtures ──────────────────────────────────────────────────────────────────

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const HOMEPAGE_URL = 'https://acme.example.com';
const FOUNDER_ID = '00000000-0000-4000-8000-000000000099';

function makeJob(data: Record<string, unknown>): Job {
  return { data } as Job;
}

// ── Mock factories ────────────────────────────────────────────────────────────

function makeMockService() {
  return {
    autoImport: jest.fn().mockResolvedValue({
      extraction: { product_name: 'Acme', value_prop: 'Great', tariffs: [], features: [] },
      productFactsId: 'pf-id',
      sourceIds: ['src-1'],
    }),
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
    it('sets status running, calls autoImport with job data, then sets status ready', async () => {
      const job = makeJob({
        projectId: PROJECT_ID,
        homepageUrl: HOMEPAGE_URL,
        founderId: FOUNDER_ID,
      });

      await processor.process(job);

      // First update: running with errorMessage: null
      expect(mockPrisma.onboardingImport.update).toHaveBeenNthCalledWith(1, {
        where: { projectId: PROJECT_ID },
        data: { status: 'running', errorMessage: null },
      });

      // autoImport called with payload args
      expect(mockService.autoImport).toHaveBeenCalledWith(PROJECT_ID, HOMEPAGE_URL, FOUNDER_ID);

      // Second update: ready
      expect(mockPrisma.onboardingImport.update).toHaveBeenNthCalledWith(2, {
        where: { projectId: PROJECT_ID },
        data: { status: 'ready', errorMessage: null },
      });

      expect(mockPrisma.onboardingImport.update).toHaveBeenCalledTimes(2);
    });
  });

  // ── autoImport throws ─────────────────────────────────────────────────────

  describe('autoImport throws', () => {
    it('sets status failed with errorMessage and does NOT rethrow', async () => {
      mockService.autoImport.mockRejectedValueOnce(new Error('URL returned HTTP 404'));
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
  });

  // ── failure-path status write itself rejecting ────────────────────────────

  describe('status write failure', () => {
    it('resolves even when the failed-status prisma write rejects', async () => {
      mockService.autoImport.mockRejectedValueOnce(new Error('fetch failed'));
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
