/**
 * TemplatePregenerateProcessor unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * Since T3 (single enqueue authority): this processor no longer enqueues
 * onboarding-starter-email. That responsibility moved to BrandProfileService.capture().
 * Tests here verify the processor completes without enqueuing starters (inverted from prior spec).
 */

import { Test, TestingModule } from '@nestjs/testing';
import { TemplatePregenerateProcessor } from '../template-pregenerate.processor.js';
import { TemplateGeneratorService } from '../template-generator.service.js';
import type { Job } from 'bullmq';
import type { TemplatePregenerateJobPayload } from '../template-pregenerate.processor.js';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const BRAND_PROFILE_ID = '00000000-0000-4000-8000-000000000010';

function makeJob(payload: TemplatePregenerateJobPayload): Job<TemplatePregenerateJobPayload> {
  return { data: payload, id: 'job-1' } as Job<TemplatePregenerateJobPayload>;
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('TemplatePregenerateProcessor', () => {
  let processor: TemplatePregenerateProcessor;
  let generatorMock: jest.Mocked<Pick<TemplateGeneratorService, 'preGenerateForProject'>>;

  beforeEach(async () => {
    generatorMock = {
      preGenerateForProject: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TemplatePregenerateProcessor,
        { provide: TemplateGeneratorService, useValue: generatorMock },
      ],
    }).compile();

    processor = module.get(TemplatePregenerateProcessor);
  });

  it('calls preGenerateForProject with the projectId from job payload', async () => {
    generatorMock.preGenerateForProject.mockResolvedValue({ templateIds: ['id-1', 'id-2'] });

    const job = makeJob({
      projectId: PROJECT_ID,
      brandProfileId: BRAND_PROFILE_ID,
      triggeredBy: 'first_activation',
    });

    await processor.process(job);

    expect(generatorMock.preGenerateForProject).toHaveBeenCalledWith(PROJECT_ID);
    expect(generatorMock.preGenerateForProject).toHaveBeenCalledTimes(1);
  });

  it('bubbles errors from preGenerateForProject to BullMQ for retry', async () => {
    const error = new Error('Anthropic API timeout');
    generatorMock.preGenerateForProject.mockRejectedValue(error);

    const job = makeJob({
      projectId: PROJECT_ID,
      brandProfileId: BRAND_PROFILE_ID,
      triggeredBy: 'first_activation',
    });

    await expect(processor.process(job)).rejects.toThrow('Anthropic API timeout');
  });

  it('handles manual_regen triggeredBy correctly', async () => {
    generatorMock.preGenerateForProject.mockResolvedValue({ templateIds: ['new-id-1'] });

    const job = makeJob({
      projectId: PROJECT_ID,
      brandProfileId: BRAND_PROFILE_ID,
      triggeredBy: 'manual_regen',
    });

    await processor.process(job);

    // Should still call preGenerateForProject regardless of triggeredBy
    expect(generatorMock.preGenerateForProject).toHaveBeenCalledWith(PROJECT_ID);
  });

  it('completes without enqueuing starter-email on first_activation (single authority: BrandProfileService)', async () => {
    // Since T3: onboarding-starter-email is enqueued by BrandProfileService.capture() only.
    // The processor completing successfully is all that's needed — no queue injection required.
    generatorMock.preGenerateForProject.mockResolvedValue({ templateIds: ['id-1'] });

    const job = makeJob({
      projectId: PROJECT_ID,
      brandProfileId: BRAND_PROFILE_ID,
      triggeredBy: 'first_activation',
    });

    await expect(processor.process(job)).resolves.toBeUndefined();
    // Processor has no queue injection — simply asserts the job runs to completion.
    expect(generatorMock.preGenerateForProject).toHaveBeenCalledWith(PROJECT_ID);
  });

  it('completes without enqueuing starter-email on manual_regen', async () => {
    generatorMock.preGenerateForProject.mockResolvedValue({ templateIds: ['id-1'] });

    const job = makeJob({
      projectId: PROJECT_ID,
      brandProfileId: BRAND_PROFILE_ID,
      triggeredBy: 'manual_regen',
    });

    await expect(processor.process(job)).resolves.toBeUndefined();
    expect(generatorMock.preGenerateForProject).toHaveBeenCalledWith(PROJECT_ID);
  });
});
