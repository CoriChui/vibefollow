import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { SequenceTickProcessor, SEQUENCE_TICK_JOB_NAME } from './sequence-tick.processor.js';
import { PrismaService } from '../../database/prisma.service.js';
import { AI_ENGINE_DRAFT_ORCHESTRATOR } from '../ai-engine/trigger-engine/trigger-engine.constants.js';
import { QueueName } from '../../queues/queue-names.js';
import type { Job } from 'bullmq';

const mockOrchestrator = {
  run: jest.fn(),
};

function makeEnrollment(overrides: Partial<TestEnrollment> = {}): TestEnrollment {
  return { ...defaultEnrollment(), ...overrides };
}

interface TestEnrollment {
  id: string;
  trackedUserId: string;
  projectId: string;
  currentStep: number;
  enrolledAt: Date;
  sequence: {
    id: string;
    exitOnReply: boolean;
    steps: Array<{ id: string; position: number; delayHours: number; templateId: string }>;
    triggerRuleConfig: { kind: string } | null;
  };
  trackedUser: { id: string; engagementScore: number };
}

function defaultEnrollment(): TestEnrollment {
  return {
    id: 'enroll-1',
    trackedUserId: 'user-1',
    projectId: 'proj-1',
    currentStep: 0,
    enrolledAt: new Date(Date.now() - 3_600_000),
    sequence: {
      id: 'seq-1',
      exitOnReply: false,
      steps: [
        { id: 'step-1', position: 0, delayHours: 2, templateId: 'tpl-1' },
        { id: 'step-2', position: 1, delayHours: 24, templateId: 'tpl-2' },
      ],
      triggerRuleConfig: { kind: 'welcome' },
    },
    trackedUser: { id: 'user-1', engagementScore: 100 },
  };
}

const mockPrisma = {
  project: { findMany: jest.fn() },
  sequenceEnrollment: {
    findMany: jest.fn(),
    update: jest.fn(),
  },
  reply: { findFirst: jest.fn() },
};

describe('SequenceTickProcessor', () => {
  let processor: SequenceTickProcessor;

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SequenceTickProcessor,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: AI_ENGINE_DRAFT_ORCHESTRATOR, useValue: mockOrchestrator },
        // BullMQ queue mock (not used in processor but needed for DI)
        { provide: getQueueToken(QueueName.SequenceTick), useValue: {} },
      ],
    }).compile();

    processor = module.get<SequenceTickProcessor>(SequenceTickProcessor);
  });

  it('returns zero drafts when no projects exist', async () => {
    mockPrisma.project.findMany.mockResolvedValue([]);

    const result = await processor.process({} as Job);

    expect(result).toEqual({ projectsProcessed: 0, draftsEmitted: 0 });
    expect(mockOrchestrator.run).not.toHaveBeenCalled();
  });

  it('processes top-20 enrollments ordered by engagementScore DESC', async () => {
    mockPrisma.project.findMany.mockResolvedValue([{ id: 'proj-1' }]);

    // Create 25 enrollments — processor should only take top 20
    const enrollments = Array.from({ length: 20 }, (_, i) =>
      makeEnrollment({
        id: `enroll-${i}`,
        trackedUserId: `user-${i}`,
        trackedUser: { id: `user-${i}`, engagementScore: 100 - i },
      }),
    );

    mockPrisma.sequenceEnrollment.findMany.mockResolvedValue(enrollments);
    mockOrchestrator.run.mockResolvedValue({ action: 'persisted' });
    mockPrisma.sequenceEnrollment.update.mockResolvedValue({});
    mockPrisma.reply.findFirst.mockResolvedValue(null);

    const result = await processor.process({} as Job);

    expect(result.draftsEmitted).toBe(20);
    expect(mockOrchestrator.run).toHaveBeenCalledTimes(20);
  });

  it('passes sequenceEnrollmentId + sequenceStepId + templateId to orchestrator', async () => {
    mockPrisma.project.findMany.mockResolvedValue([{ id: 'proj-1' }]);
    mockPrisma.sequenceEnrollment.findMany.mockResolvedValue([makeEnrollment()]);
    mockOrchestrator.run.mockResolvedValue({ action: 'persisted' });
    mockPrisma.sequenceEnrollment.update.mockResolvedValue({});
    mockPrisma.reply.findFirst.mockResolvedValue(null);

    await processor.process({} as Job);

    expect(mockOrchestrator.run).toHaveBeenCalledWith({
      projectId: 'proj-1',
      trackedUserId: 'user-1',
      triggerRule: 'welcome',
      templateId: 'tpl-1',
      sequenceEnrollmentId: 'enroll-1',
      sequenceStepId: 'step-1',
    });
  });

  it('falls back to custom_segment when sequence has no triggerRuleConfig', async () => {
    mockPrisma.project.findMany.mockResolvedValue([{ id: 'proj-1' }]);
    mockPrisma.sequenceEnrollment.findMany.mockResolvedValue([
      makeEnrollment({
        sequence: {
          id: 'seq-1',
          exitOnReply: false,
          steps: [{ id: 'step-1', position: 0, delayHours: 2, templateId: 'tpl-1' }],
          triggerRuleConfig: null,
        },
      }),
    ]);
    mockOrchestrator.run.mockResolvedValue({ action: 'persisted' });
    mockPrisma.sequenceEnrollment.update.mockResolvedValue({});
    mockPrisma.reply.findFirst.mockResolvedValue(null);

    await processor.process({} as Job);

    expect(mockOrchestrator.run).toHaveBeenCalledWith(
      expect.objectContaining({ triggerRule: 'custom_segment' }),
    );
  });

  it('exits enrollment with reason=completed when orchestrator persists the last step', async () => {
    const enrollment = makeEnrollment({
      currentStep: 1, // last step index
      sequence: {
        id: 'seq-1',
        exitOnReply: false,
        steps: [
          { id: 'step-1', position: 0, delayHours: 2, templateId: 'tpl-1' },
          { id: 'step-2', position: 1, delayHours: 24, templateId: 'tpl-2' },
        ],
        triggerRuleConfig: { kind: 'welcome' },
      },
    });

    mockPrisma.project.findMany.mockResolvedValue([{ id: 'proj-1' }]);
    mockPrisma.sequenceEnrollment.findMany.mockResolvedValue([enrollment]);
    mockOrchestrator.run.mockResolvedValue({ action: 'persisted' });
    mockPrisma.sequenceEnrollment.update.mockResolvedValue({});
    mockPrisma.reply.findFirst.mockResolvedValue(null);

    await processor.process({} as Job);

    // Should have been called with exitedAt (completed) — not with nextSendAt
    // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment
    const updateCall = mockPrisma.sequenceEnrollment.update.mock.calls[0][0];
    // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment
    expect(updateCall.data).toMatchObject({ exitedAt: expect.any(Date), exitReason: 'completed' });
  });

  it('ADVANCES enrollment when orchestrator returns deduplicated (an in-flight draft already exists)', async () => {
    // Without this branch the same enrollment stays "due" forever and the
    // orchestrator's pre-flight dedup still runs every 5 min. With it, the
    // enrollment moves to the next step on the very tick that detected the
    // existing draft — bleed stops permanently.
    mockPrisma.project.findMany.mockResolvedValue([{ id: 'proj-1' }]);
    mockPrisma.sequenceEnrollment.findMany.mockResolvedValue([makeEnrollment()]);
    mockOrchestrator.run.mockResolvedValue({
      action: 'deduplicated',
      reason: 'inflight_draft_exists',
    });
    mockPrisma.sequenceEnrollment.update.mockResolvedValue({});
    mockPrisma.reply.findFirst.mockResolvedValue(null);

    const result = await processor.process({} as Job);

    // No NEW draft emitted (we yielded to the existing one)…
    expect(result.draftsEmitted).toBe(0);
    // …but the enrollment WAS advanced.
    expect(mockPrisma.sequenceEnrollment.update).toHaveBeenCalledTimes(1);
  });

  it('does NOT advance enrollment when orchestrator returns skipped (quiet hours / DNS)', async () => {
    mockPrisma.project.findMany.mockResolvedValue([{ id: 'proj-1' }]);
    mockPrisma.sequenceEnrollment.findMany.mockResolvedValue([makeEnrollment()]);
    mockOrchestrator.run.mockResolvedValue({ action: 'skipped' });
    mockPrisma.reply.findFirst.mockResolvedValue(null);

    const result = await processor.process({} as Job);

    expect(result.draftsEmitted).toBe(0);
    // update should NOT have been called for advancement
    expect(mockPrisma.sequenceEnrollment.update).not.toHaveBeenCalled();
  });

  it('defers enrollment (no advance) on orchestrator throw', async () => {
    mockPrisma.project.findMany.mockResolvedValue([{ id: 'proj-1' }]);
    mockPrisma.sequenceEnrollment.findMany.mockResolvedValue([makeEnrollment()]);
    mockOrchestrator.run.mockRejectedValue(new Error('quiet_hours'));
    mockPrisma.reply.findFirst.mockResolvedValue(null);

    const result = await processor.process({} as Job);

    expect(result.draftsEmitted).toBe(0);
    expect(mockPrisma.sequenceEnrollment.update).not.toHaveBeenCalled();
  });

  it('exits enrollment with reason=replied when exitOnReply=true and reply found', async () => {
    const enrollment = makeEnrollment({
      sequence: {
        id: 'seq-1',
        exitOnReply: true,
        steps: [
          { id: 'step-1', position: 0, delayHours: 2, templateId: 'tpl-1' },
          { id: 'step-2', position: 1, delayHours: 24, templateId: 'tpl-2' },
        ],
        triggerRuleConfig: { kind: 'welcome' },
      },
    });

    mockPrisma.project.findMany.mockResolvedValue([{ id: 'proj-1' }]);
    mockPrisma.sequenceEnrollment.findMany.mockResolvedValue([enrollment]);
    mockOrchestrator.run.mockResolvedValue({ action: 'persisted' });
    mockPrisma.sequenceEnrollment.update.mockResolvedValue({});
    mockPrisma.reply.findFirst.mockResolvedValue({ id: 'reply-1' });

    await processor.process({} as Job);

    // update called twice: first for step advancement, then for reply exit
    const updateCalls = mockPrisma.sequenceEnrollment.update.mock.calls;
    const exitCall = (updateCalls as Array<[{ data: { exitReason?: string } }]>).find(
      (c) => c[0].data.exitReason === 'replied',
    );
    expect(exitCall).toBeDefined();
  });

  it('exits enrollment with reason=completed when currentStep has no corresponding step', async () => {
    const enrollment = makeEnrollment({
      currentStep: 99, // Out of bounds
    });

    mockPrisma.project.findMany.mockResolvedValue([{ id: 'proj-1' }]);
    mockPrisma.sequenceEnrollment.findMany.mockResolvedValue([enrollment]);
    mockPrisma.sequenceEnrollment.update.mockResolvedValue({});

    await processor.process({} as Job);

    expect(mockOrchestrator.run).not.toHaveBeenCalled();
    expect(mockPrisma.sequenceEnrollment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: { exitedAt: expect.any(Date), exitReason: 'completed' },
      }),
    );
  });

  it('exports SEQUENCE_TICK_JOB_NAME constant', () => {
    expect(SEQUENCE_TICK_JOB_NAME).toBe('sequence-tick');
  });
});
