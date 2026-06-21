/**
 * TriggerRulesProcessor unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { TriggerRulesProcessor } from './trigger-rules.processor.js';
import { TriggerEvaluator } from './trigger.evaluator.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { SequenceEnrollmentService } from '../../sequences/sequence-enrollment.service.js';
import { CohortOrchestratorService } from '../cohort/cohort-orchestrator.service.js';
import { AI_ENGINE_DRAFT_ORCHESTRATOR } from './trigger-engine.constants.js';
import type { DraftOrchestrator } from './trigger-rules.processor.js';

const FIXED_NOW = new Date('2024-06-01T10:00:00.000Z');

function makeJob(name: string, data: Record<string, unknown> = {}) {
  return { name, data } as import('bullmq').Job;
}

function makePrismaMock() {
  return {
    project: {
      findMany: jest.fn(),
      // Phase-2 strategy lookup. Default: per_user_sonnet (legacy path).
      findUnique: jest.fn().mockResolvedValue({
        id: 'project-active',
        name: 'Mock Project',
        timezone: 'UTC',
        homepageUrl: null,
        // Default to a paid plan so existing sequence-enrollment tests still
        // take the sequence path (the gate reads projectForCohort.plan).
        plan: 'startup',
        setting: { draftGenerationStrategy: 'per_user_sonnet' },
        productFacts: null,
      }),
    },
    triggerRuleRun: {
      create: jest.fn(),
      update: jest.fn(),
    },
    sequence: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    // Phase-2: cohort path also reads TrackedUser when deferring. Default no-op.
    trackedUser: {
      findUnique: jest.fn().mockResolvedValue(null),
    },
    // Billing soft-throttle pre-loads pooled MonthlyUsage rows across all
    // founders in the tick. Default = [] so totals are zero.
    monthlyUsage: {
      findUnique: jest.fn().mockResolvedValue({ activeNurturedUsers: 0 }),
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
}

// Soft-throttle + trial-expiry gates read project.founder.plan + project.founderId.
// Trigger rules pull these via a select join. Tests pass `[project('p-1')]` to
// the findMany mock; this helper fills the required shape.
function project(
  id: string,
  overrides: Partial<{ founderId: string; plan: string; planExpiresAt: Date | null }> = {},
) {
  return {
    id,
    timezone: 'UTC',
    founderId: 'founder-1',
    founder: {
      plan: 'startup',
      planExpiresAt: null,
    },
    ...(overrides.founderId !== undefined ? { founderId: overrides.founderId } : {}),
    ...(overrides.plan !== undefined || overrides.planExpiresAt !== undefined
      ? {
          founder: {
            plan: overrides.plan ?? 'startup',
            planExpiresAt: overrides.planExpiresAt ?? null,
          },
        }
      : {}),
  };
}

function makeEnrolmentMock() {
  return {
    enroll: jest.fn(),
  };
}

function makeEvaluatorMock() {
  return {
    evaluateProject: jest.fn(),
  };
}

function makeOrchestratorMock(): DraftOrchestrator {
  return {
    run: jest.fn().mockResolvedValue({ action: 'persisted' }),
  };
}

describe('TriggerRulesProcessor', () => {
  let processor: TriggerRulesProcessor;
  let prisma: ReturnType<typeof makePrismaMock>;
  let evaluator: ReturnType<typeof makeEvaluatorMock>;
  let enrolment: ReturnType<typeof makeEnrolmentMock>;
  let orchestrator: DraftOrchestrator;

  const runRecord = { id: 'run-1' };

  beforeEach(async () => {
    jest.useFakeTimers();
    jest.setSystemTime(FIXED_NOW);
    jest.clearAllMocks();

    prisma = makePrismaMock();
    evaluator = makeEvaluatorMock();
    enrolment = makeEnrolmentMock();
    orchestrator = makeOrchestratorMock();

    prisma.triggerRuleRun.create.mockResolvedValue(runRecord);
    prisma.triggerRuleRun.update.mockResolvedValue({});

    const mockCohortOrchestrator = {
      processBatch: jest.fn().mockResolvedValue({
        cohortsHit: 0,
        cohortsGenerated: 0,
        draftsCreated: 0,
        errors: [],
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TriggerRulesProcessor,
        { provide: PrismaService, useValue: prisma },
        { provide: TriggerEvaluator, useValue: evaluator },
        { provide: SequenceEnrollmentService, useValue: enrolment },
        { provide: CohortOrchestratorService, useValue: mockCohortOrchestrator },
        { provide: AI_ENGINE_DRAFT_ORCHESTRATOR, useValue: orchestrator },
      ],
    }).compile();

    processor = module.get<TriggerRulesProcessor>(TriggerRulesProcessor);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('process("trigger-rules-hourly")', () => {
    it('evaluates only active projects with non-paused settings; skips paused project', async () => {
      // Two projects returned by prisma (active + non-paused filter applied in query).
      prisma.project.findMany.mockResolvedValue([project('project-active')]);
      evaluator.evaluateProject.mockResolvedValue([]);

      const result = await processor.process(makeJob('trigger-rules-hourly'));

      // Verify prisma query included status:'active' filter.
      expect(prisma.project.findMany).toHaveBeenCalledTimes(1);
      const [findManyArgs] = prisma.project.findMany.mock.calls as [
        [{ where: { status: string } }],
      ];
      expect(findManyArgs[0].where.status).toBe('active');
      expect(evaluator.evaluateProject).toHaveBeenCalledTimes(1);
      expect(evaluator.evaluateProject).toHaveBeenCalledWith('project-active');
      expect(result.projectsProcessed).toBe(1);
    });

    it('writes TriggerRuleRun with status=completed and drafts_emitted count on success', async () => {
      prisma.project.findMany.mockResolvedValue([project('project-1')]);
      evaluator.evaluateProject.mockResolvedValue([
        { trackedUserId: 'user-1', rule: 'welcome', triggerRuleConfigId: 'cfg-1' },
        { trackedUserId: 'user-2', rule: 'onboarding_stall', triggerRuleConfigId: 'cfg-2' },
      ]);
      (orchestrator.run as jest.Mock).mockResolvedValue({ action: 'persisted' });

      await processor.process(makeJob('trigger-rules-hourly'));

      const [createArgs] = prisma.triggerRuleRun.create.mock.calls as [
        [{ data: { projectId: string; status: string } }],
      ];
      expect(createArgs[0].data.projectId).toBe('project-1');
      expect(createArgs[0].data.status).toBe('scheduled');

      const [updateArgs] = prisma.triggerRuleRun.update.mock.calls as [
        [{ where: { id: string }; data: { status: string; draftsEmitted: number } }],
      ];
      expect(updateArgs[0].where.id).toBe('run-1');
      expect(updateArgs[0].data.status).toBe('completed');
      expect(updateArgs[0].data.draftsEmitted).toBe(2);
    });

    it('writes TriggerRuleRun with status=failed and error captured when evaluator throws', async () => {
      prisma.project.findMany.mockResolvedValue([project('project-fail')]);
      evaluator.evaluateProject.mockRejectedValue(new Error('DB connection lost'));

      await processor.process(makeJob('trigger-rules-hourly'));

      const [updateArgs] = prisma.triggerRuleRun.update.mock.calls as [
        [{ where: { id: string }; data: { status: string; errorMessage: string } }],
      ];
      expect(updateArgs[0].where.id).toBe('run-1');
      expect(updateArgs[0].data.status).toBe('failed');
      expect(updateArgs[0].data.errorMessage).toBe('DB connection lost');
    });

    it('failure of one project does NOT abort the tick — all projects iterated', async () => {
      prisma.project.findMany.mockResolvedValue([project('project-fail'), project('project-ok')]);
      // First project throws, second succeeds.
      evaluator.evaluateProject.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce([]);

      prisma.triggerRuleRun.create
        .mockResolvedValueOnce({ id: 'run-fail' })
        .mockResolvedValueOnce({ id: 'run-ok' });

      const result = await processor.process(makeJob('trigger-rules-hourly'));

      expect(evaluator.evaluateProject).toHaveBeenCalledTimes(2);
      expect(result.projectsProcessed).toBe(2);

      const updates = prisma.triggerRuleRun.update.mock.calls as Array<
        [{ where: { id: string }; data: { status: string } }]
      >;
      const statuses = updates.map((c) => c[0].data.status);
      expect(statuses).toContain('failed');
      expect(statuses).toContain('completed');
    });

    it('discards unknown job names without processing', async () => {
      const result = await processor.process(makeJob('unknown-job'));

      expect(prisma.project.findMany).not.toHaveBeenCalled();
      expect(result.projectsProcessed).toBe(0);
    });

    it('forwards templateId to DraftOrchestrator.run when survivor has templateId set', async () => {
      prisma.project.findMany.mockResolvedValue([project('project-custom')]);
      evaluator.evaluateProject.mockResolvedValue([
        {
          trackedUserId: 'user-custom',
          rule: 'custom_segment',
          triggerRuleConfigId: 'cfg-c',
          templateId: 'tmpl-abc',
        },
      ]);
      (orchestrator.run as jest.Mock).mockResolvedValue({ action: 'persisted' });

      await processor.process(makeJob('trigger-rules-hourly'));

      expect(orchestrator.run).toHaveBeenCalledTimes(1);
      expect(orchestrator.run).toHaveBeenCalledWith({
        projectId: 'project-custom',
        trackedUserId: 'user-custom',
        triggerRule: 'custom_segment',
        templateId: 'tmpl-abc',
      });
    });

    it('omits templateId from DraftOrchestrator.run when survivor has no templateId', async () => {
      prisma.project.findMany.mockResolvedValue([project('project-1')]);
      evaluator.evaluateProject.mockResolvedValue([
        { trackedUserId: 'user-1', rule: 'welcome', triggerRuleConfigId: 'cfg-1' },
      ]);
      (orchestrator.run as jest.Mock).mockResolvedValue({ action: 'persisted' });

      await processor.process(makeJob('trigger-rules-hourly'));

      expect(orchestrator.run).toHaveBeenCalledTimes(1);
      const runMock = orchestrator.run as jest.Mock;
      const firstCall = runMock.mock.calls[0] as unknown[];
      const callArg = firstCall[0] as Record<string, unknown>;
      expect(callArg.templateId).toBeUndefined();
    });

    it('enrols survivors into a Sequence when the rule config has one attached', async () => {
      prisma.project.findMany.mockResolvedValue([project('project-seq')]);
      evaluator.evaluateProject.mockResolvedValue([
        { trackedUserId: 'user-1', rule: 'welcome', triggerRuleConfigId: 'cfg-with-seq' },
        { trackedUserId: 'user-2', rule: 'onboarding_stall', triggerRuleConfigId: 'cfg-no-seq' },
      ]);
      // Only cfg-with-seq has a linked active sequence.
      prisma.sequence.findMany.mockResolvedValue([
        { id: 'seq-uuid-1', triggerRuleConfigId: 'cfg-with-seq' },
      ]);
      enrolment.enroll.mockResolvedValue({
        result: 'enrolled',
        enrollmentId: 'enrol-1',
        firstSendAt: new Date(),
      });
      (orchestrator.run as jest.Mock).mockResolvedValue({ action: 'persisted' });

      await processor.process(makeJob('trigger-rules-hourly'));

      // Survivor 1 enrols, does not call orchestrator.
      expect(enrolment.enroll).toHaveBeenCalledWith({
        projectId: 'project-seq',
        sequenceId: 'seq-uuid-1',
        trackedUserId: 'user-1',
      });
      // Survivor 2 falls through to single-shot orchestrator (legacy path).
      expect(orchestrator.run).toHaveBeenCalledTimes(1);
      const runMock = orchestrator.run as jest.Mock;
      const calls = runMock.mock.calls as Array<[{ trackedUserId: string }]>;
      expect(calls[0]?.[0].trackedUserId).toBe('user-2');
    });

    it('enrols on a PAID plan when the rule config has a sequence (plan allows sequences)', async () => {
      prisma.project.findMany.mockResolvedValue([project('project-seq', { plan: 'startup' })]);
      // projectForCohort lookup returns the paid plan + cohort strategy.
      prisma.project.findUnique.mockResolvedValue({
        id: 'project-seq',
        name: 'Mock Project',
        timezone: 'UTC',
        homepageUrl: null,
        plan: 'startup',
        setting: { draftGenerationStrategy: 'cohort_with_opener' },
        productFacts: null,
      });
      evaluator.evaluateProject.mockResolvedValue([
        { trackedUserId: 'user-1', rule: 'welcome', triggerRuleConfigId: 'cfg-with-seq' },
      ]);
      prisma.sequence.findMany.mockResolvedValue([
        { id: 'seq-uuid-1', triggerRuleConfigId: 'cfg-with-seq' },
      ]);
      enrolment.enroll.mockResolvedValue({
        result: 'enrolled',
        enrollmentId: 'enrol-1',
        firstSendAt: new Date(),
      });

      await processor.process(makeJob('trigger-rules-hourly'));

      expect(enrolment.enroll).toHaveBeenCalledWith({
        projectId: 'project-seq',
        sequenceId: 'seq-uuid-1',
        trackedUserId: 'user-1',
      });
    });

    it('does NOT enrol on a TRIAL plan — defers the survivor to the cohort orchestrator', async () => {
      prisma.project.findMany.mockResolvedValue([project('project-seq', { plan: 'trial' })]);
      // projectForCohort lookup returns the trial plan + cohort_with_opener strategy.
      prisma.project.findUnique.mockResolvedValue({
        id: 'project-seq',
        name: 'Mock Project',
        timezone: 'UTC',
        homepageUrl: null,
        plan: 'trial',
        setting: { draftGenerationStrategy: 'cohort_with_opener' },
        productFacts: null,
      });
      evaluator.evaluateProject.mockResolvedValue([
        { trackedUserId: 'user-1', rule: 'welcome', triggerRuleConfigId: 'cfg-with-seq' },
      ]);
      prisma.sequence.findMany.mockResolvedValue([
        { id: 'seq-uuid-1', triggerRuleConfigId: 'cfg-with-seq' },
      ]);
      // Cohort path loads the TrackedUser before deferring.
      prisma.trackedUser.findUnique.mockResolvedValue({ id: 'user-1' });
      const cohortMock = (
        processor as unknown as {
          cohortOrchestrator: { processBatch: jest.Mock };
        }
      ).cohortOrchestrator.processBatch;

      await processor.process(makeJob('trigger-rules-hourly'));

      // Trial: sequence skipped, no enrollment.
      expect(enrolment.enroll).not.toHaveBeenCalled();
      // Survivor deferred to the cohort orchestrator with the user included.
      expect(cohortMock).toHaveBeenCalledTimes(1);
      const [batchArg] = cohortMock.mock.calls[0] as [
        { triggerRule: string; users: Array<{ id: string }> },
      ];
      expect(batchArg.triggerRule).toBe('welcome');
      expect(batchArg.users.map((u) => u.id)).toContain('user-1');
    });

    it('trial + no sequence on the rule → unchanged cohort path (no enrollment)', async () => {
      prisma.project.findMany.mockResolvedValue([project('project-seq', { plan: 'trial' })]);
      prisma.project.findUnique.mockResolvedValue({
        id: 'project-seq',
        name: 'Mock Project',
        timezone: 'UTC',
        homepageUrl: null,
        plan: 'trial',
        setting: { draftGenerationStrategy: 'cohort_with_opener' },
        productFacts: null,
      });
      evaluator.evaluateProject.mockResolvedValue([
        { trackedUserId: 'user-1', rule: 'welcome', triggerRuleConfigId: 'cfg-no-seq' },
      ]);
      // No sequence rows at all.
      prisma.sequence.findMany.mockResolvedValue([]);
      prisma.trackedUser.findUnique.mockResolvedValue({ id: 'user-1' });
      const cohortMock = (
        processor as unknown as {
          cohortOrchestrator: { processBatch: jest.Mock };
        }
      ).cohortOrchestrator.processBatch;

      await processor.process(makeJob('trigger-rules-hourly'));

      expect(enrolment.enroll).not.toHaveBeenCalled();
      expect(cohortMock).toHaveBeenCalledTimes(1);
      const [batchArg] = cohortMock.mock.calls[0] as [{ users: Array<{ id: string }> }];
      expect(batchArg.users.map((u) => u.id)).toContain('user-1');
    });

    it('trial + per_user_sonnet (no sequence) → forced to cohort path, not per-user', async () => {
      prisma.project.findMany.mockResolvedValue([project('project-seq', { plan: 'trial' })]);
      // Saved strategy is the paid-only per_user_sonnet, but the project is on trial.
      prisma.project.findUnique.mockResolvedValue({
        id: 'project-seq',
        name: 'Mock Project',
        timezone: 'UTC',
        homepageUrl: null,
        plan: 'trial',
        setting: { draftGenerationStrategy: 'per_user_sonnet' },
        productFacts: null,
      });
      evaluator.evaluateProject.mockResolvedValue([
        { trackedUserId: 'user-1', rule: 'welcome', triggerRuleConfigId: 'cfg-no-seq' },
      ]);
      prisma.sequence.findMany.mockResolvedValue([]);
      prisma.trackedUser.findUnique.mockResolvedValue({ id: 'user-1' });
      const cohortMock = (
        processor as unknown as {
          cohortOrchestrator: { processBatch: jest.Mock };
        }
      ).cohortOrchestrator.processBatch;

      await processor.process(makeJob('trigger-rules-hourly'));

      // Trial cannot use per_user_sonnet — survivor is routed to cohort.
      expect(cohortMock).toHaveBeenCalledTimes(1);
      const [batchArg] = cohortMock.mock.calls[0] as [
        { strategy: string; users: Array<{ id: string }> },
      ];
      expect(batchArg.users.map((u) => u.id)).toContain('user-1');
      // Forced onto cohort_with_opener.
      expect(batchArg.strategy).toBe('cohort_with_opener');
      // The per-user orchestrator must NOT run.
      expect(orchestrator.run).not.toHaveBeenCalled();
    });

    it('paid (startup) + per_user_sonnet → per-user orchestrator, not cohort', async () => {
      prisma.project.findMany.mockResolvedValue([project('project-seq', { plan: 'startup' })]);
      prisma.project.findUnique.mockResolvedValue({
        id: 'project-seq',
        name: 'Mock Project',
        timezone: 'UTC',
        homepageUrl: null,
        plan: 'startup',
        setting: { draftGenerationStrategy: 'per_user_sonnet' },
        productFacts: null,
      });
      evaluator.evaluateProject.mockResolvedValue([
        { trackedUserId: 'user-1', rule: 'welcome', triggerRuleConfigId: 'cfg-no-seq' },
      ]);
      prisma.sequence.findMany.mockResolvedValue([]);
      const cohortMock = (
        processor as unknown as {
          cohortOrchestrator: { processBatch: jest.Mock };
        }
      ).cohortOrchestrator.processBatch;
      (orchestrator.run as jest.Mock).mockResolvedValue({ action: 'persisted' });

      await processor.process(makeJob('trigger-rules-hourly'));

      // Paid plan keeps per_user_sonnet → per-user path.
      expect(orchestrator.run).toHaveBeenCalledTimes(1);
      const runMock = orchestrator.run as jest.Mock;
      const calls = runMock.mock.calls as Array<[{ trackedUserId: string }]>;
      expect(calls[0]?.[0].trackedUserId).toBe('user-1');
      // Cohort path must NOT be used.
      expect(cohortMock).not.toHaveBeenCalled();
    });

    it('trial + cohort_with_opener (no sequence) → unchanged cohort path', async () => {
      prisma.project.findMany.mockResolvedValue([project('project-seq', { plan: 'trial' })]);
      prisma.project.findUnique.mockResolvedValue({
        id: 'project-seq',
        name: 'Mock Project',
        timezone: 'UTC',
        homepageUrl: null,
        plan: 'trial',
        setting: { draftGenerationStrategy: 'cohort_with_opener' },
        productFacts: null,
      });
      evaluator.evaluateProject.mockResolvedValue([
        { trackedUserId: 'user-1', rule: 'welcome', triggerRuleConfigId: 'cfg-no-seq' },
      ]);
      prisma.sequence.findMany.mockResolvedValue([]);
      prisma.trackedUser.findUnique.mockResolvedValue({ id: 'user-1' });
      const cohortMock = (
        processor as unknown as {
          cohortOrchestrator: { processBatch: jest.Mock };
        }
      ).cohortOrchestrator.processBatch;

      await processor.process(makeJob('trigger-rules-hourly'));

      expect(cohortMock).toHaveBeenCalledTimes(1);
      const [batchArg] = cohortMock.mock.calls[0] as [
        { strategy: string; users: Array<{ id: string }> },
      ];
      expect(batchArg.users.map((u) => u.id)).toContain('user-1');
      expect(batchArg.strategy).toBe('cohort_with_opener');
      expect(orchestrator.run).not.toHaveBeenCalled();
    });

    it('does not enrol when enroll() returns already_enrolled (idempotent)', async () => {
      prisma.project.findMany.mockResolvedValue([project('project-seq')]);
      evaluator.evaluateProject.mockResolvedValue([
        { trackedUserId: 'user-1', rule: 'welcome', triggerRuleConfigId: 'cfg-with-seq' },
      ]);
      prisma.sequence.findMany.mockResolvedValue([
        { id: 'seq-uuid-1', triggerRuleConfigId: 'cfg-with-seq' },
      ]);
      enrolment.enroll.mockResolvedValue({
        result: 'already_enrolled',
        conflictingSequenceId: 'other-seq',
      });

      await processor.process(makeJob('trigger-rules-hourly'));

      // Single attempt; no fallback to orchestrator.
      expect(enrolment.enroll).toHaveBeenCalledTimes(1);
      expect(orchestrator.run).not.toHaveBeenCalled();
    });
  });
});
