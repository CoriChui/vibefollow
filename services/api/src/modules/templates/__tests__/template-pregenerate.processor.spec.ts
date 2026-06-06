/**
 * TemplatePregenerateProcessor unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { TemplatePregenerateProcessor } from '../template-pregenerate.processor.js';
import { TemplateGeneratorService } from '../template-generator.service.js';
import { QueueName } from '../../../queues/queue-names.js';
import { STARTER_EMAIL_JOB_NAME } from '../../onboarding-starter/starter-email.processor.js';
import type { Job } from 'bullmq';
import type { TemplatePregenerateJobPayload } from '../template-pregenerate.processor.js';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const BRAND_PROFILE_ID = '00000000-0000-4000-8000-000000000010';

function makeJob(payload: TemplatePregenerateJobPayload): Job<TemplatePregenerateJobPayload> {
  return { data: payload, id: 'job-1' } as Job<TemplatePregenerateJobPayload>;
}

// ── Tests ─────────────────────────────────────────────────────────────────────

const starterQueueMock = { add: jest.fn().mockResolvedValue({}) };

describe('TemplatePregenerateProcessor', () => {
  let processor: TemplatePregenerateProcessor;
  let generatorMock: jest.Mocked<Pick<TemplateGeneratorService, 'preGenerateForProject'>>;

  beforeEach(async () => {
    starterQueueMock.add.mockClear();
    generatorMock = {
      preGenerateForProject: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TemplatePregenerateProcessor,
        { provide: TemplateGeneratorService, useValue: generatorMock },
        {
          provide: getQueueToken(QueueName.OnboardingStarterEmail),
          useValue: starterQueueMock,
        },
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

  it('enqueues the starter-email job on first_activation', async () => {
    generatorMock.preGenerateForProject.mockResolvedValue({ templateIds: ['id-1'] });

    const job = makeJob({
      projectId: PROJECT_ID,
      brandProfileId: BRAND_PROFILE_ID,
      triggeredBy: 'first_activation',
    });

    await processor.process(job);

    expect(starterQueueMock.add).toHaveBeenCalledTimes(1);
    expect(starterQueueMock.add).toHaveBeenCalledWith(
      STARTER_EMAIL_JOB_NAME,
      { projectId: PROJECT_ID },
      expect.objectContaining({ attempts: 2 }),
    );
  });

  it('does NOT enqueue the starter-email job on manual_regen', async () => {
    generatorMock.preGenerateForProject.mockResolvedValue({ templateIds: ['id-1'] });

    const job = makeJob({
      projectId: PROJECT_ID,
      brandProfileId: BRAND_PROFILE_ID,
      triggeredBy: 'manual_regen',
    });

    await processor.process(job);

    expect(starterQueueMock.add).not.toHaveBeenCalled();
  });
});
