/**
 * BrandCaptureProcessor unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * Since T3 (single enqueue authority): this processor does NOT enqueue
 * template-pregenerate. That responsibility moved exclusively to
 * BrandProfileService.capture(). Tests here verify the processor invokes
 * the service and completes without enqueuing template-pregen (inverted from
 * the old duplicate site).
 */

import { Test, TestingModule } from '@nestjs/testing';
import { BrandCaptureProcessor } from './brand-capture.processor.js';
import { BrandProfileService } from './brand-profile.service.js';
import type { Job } from 'bullmq';
import type { BrandCaptureJobPayload } from './brand-capture.types.js';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const BRAND_PROFILE_ID = '00000000-0000-4000-8000-000000000010';
const FOUNDER_ID = '00000000-0000-4000-8000-000000000002';
const FAKE_URL = 'https://example.com';

function makeJob(payload: BrandCaptureJobPayload): Job<BrandCaptureJobPayload> {
  return { data: payload, id: 'job-1' } as Job<BrandCaptureJobPayload>;
}

const FAKE_BRAND_PROFILE_V1 = {
  id: BRAND_PROFILE_ID,
  projectId: PROJECT_ID,
  capturedVersion: 1,
};

const FAKE_BRAND_PROFILE_V2 = {
  id: BRAND_PROFILE_ID,
  projectId: PROJECT_ID,
  capturedVersion: 2,
};

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('BrandCaptureProcessor', () => {
  let processor: BrandCaptureProcessor;
  let brandProfileServiceMock: jest.Mocked<Pick<BrandProfileService, 'capture'>>;

  beforeEach(async () => {
    brandProfileServiceMock = {
      capture: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BrandCaptureProcessor,
        { provide: BrandProfileService, useValue: brandProfileServiceMock },
      ],
    }).compile();

    processor = module.get(BrandCaptureProcessor);
  });

  it('calls BrandProfileService.capture with the correct args from job payload', async () => {
    brandProfileServiceMock.capture.mockResolvedValue(
      FAKE_BRAND_PROFILE_V1 as unknown as import('@prisma/client').BrandProfile,
    );

    const job = makeJob({
      projectId: PROJECT_ID,
      url: FAKE_URL,
      triggeredBy: 'auto',
      founderId: FOUNDER_ID,
    });

    await processor.process(job);

    expect(brandProfileServiceMock.capture).toHaveBeenCalledTimes(1);
    expect(brandProfileServiceMock.capture).toHaveBeenCalledWith(PROJECT_ID, FAKE_URL, {
      triggeredBy: 'auto',
      founderId: FOUNDER_ID,
    });
  });

  it('does NOT enqueue template-pregenerate (single authority: BrandProfileService)', async () => {
    // The old duplicate enqueue site was removed in T3. The service's capture()
    // is the only place that enqueues template-pregenerate. This processor has
    // no queue injection — simply assert the job runs to completion.
    brandProfileServiceMock.capture.mockResolvedValue(
      FAKE_BRAND_PROFILE_V1 as unknown as import('@prisma/client').BrandProfile,
    );

    const job = makeJob({
      projectId: PROJECT_ID,
      url: FAKE_URL,
      triggeredBy: 'auto',
      founderId: FOUNDER_ID,
    });

    await expect(processor.process(job)).resolves.toBeUndefined();
  });

  it('does NOT enqueue template-pregenerate even on capturedVersion > 1 (no queue injection)', async () => {
    brandProfileServiceMock.capture.mockResolvedValue(
      FAKE_BRAND_PROFILE_V2 as unknown as import('@prisma/client').BrandProfile,
    );

    const job = makeJob({
      projectId: PROJECT_ID,
      url: FAKE_URL,
      triggeredBy: 'auto',
      founderId: FOUNDER_ID,
    });

    await expect(processor.process(job)).resolves.toBeUndefined();
  });

  it('bubbles errors from BrandProfileService.capture to BullMQ for retry', async () => {
    brandProfileServiceMock.capture.mockRejectedValue(new Error('vision pass timeout'));

    const job = makeJob({
      projectId: PROJECT_ID,
      url: FAKE_URL,
      triggeredBy: 'auto',
      founderId: FOUNDER_ID,
    });

    await expect(processor.process(job)).rejects.toThrow('vision pass timeout');
  });
});
