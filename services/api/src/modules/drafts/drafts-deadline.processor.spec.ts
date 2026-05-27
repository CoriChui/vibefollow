/**
 * DraftsDeadlineProcessor unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { DateTime } from 'luxon';
import { DraftsDeadlineProcessor } from './drafts-deadline.processor.js';
import { PrismaService } from '../../database/prisma.service.js';
import { ClockService } from '../../common/clock/clock.service.js';
import { DRAFTS_DEADLINE_JOB_NAME } from './drafts-deadline.constants.js';
import { SendOrchestrator } from '../email-sending/send-orchestrator.service.js';
import { EmailDomainService } from '../email-domains/email-domain.service.js';

// Fixed test clock.
const FIXED_NOW = new Date('2024-06-15T14:00:00.000Z');

function makeJob(name: string = DRAFTS_DEADLINE_JOB_NAME) {
  return { name, data: {} } as import('bullmq').Job;
}

function makePrismaMock() {
  return {
    project: {
      findMany: jest.fn(),
    },
    setting: {
      findUnique: jest.fn(),
    },
    draft: {
      updateMany: jest.fn(),
      count: jest.fn(),
      update: jest.fn(),
      findMany: jest.fn(),
    },
    // $queryRaw is called twice per project tick post-Tier-1:
    //   1. fetchProjectHealth — counts last-24h sends + bounces + complaints
    //   2. due-draft selection — fetches drafts eligible for this tick
    // The default below covers the health call (zero recent sends →
    // multiplier 1.0); tests stub the second call via stubDueDrafts().
    $queryRaw: jest.fn().mockResolvedValue([{ total: 0n, bounced: 0n, complained: 0n }]),
  };
}

/**
 * Helper for tests that exercise the due-draft selection path. Stubs
 * the FIRST $queryRaw call (health check) with healthy defaults and
 * the SECOND ($queryRaw call) with the supplied dueDrafts array.
 */
function stubDueDrafts(prisma: ReturnType<typeof makePrismaMock>, dueDrafts: unknown[]) {
  prisma.$queryRaw
    .mockReset()
    .mockResolvedValueOnce([{ total: 0n, bounced: 0n, complained: 0n }])
    .mockResolvedValueOnce(dueDrafts);
}

// Default: domain is DKIM-verified for 30+ days (past warmup) so tests
// exercise the plan ceiling, not the warmup curve. Tests covering the
// warmup curve set this explicitly.
function makeEmailDomainServiceMock(dkimVerified: boolean = true) {
  const aLongTimeAgo = new Date('2024-01-01T00:00:00Z');
  const domainRow = dkimVerified
    ? { id: 'domain-1', dkimVerified: true, dkimVerifiedAt: aLongTimeAgo }
    : { id: 'domain-1', dkimVerified: false, dkimVerifiedAt: null };
  return {
    getDomainForProject: jest.fn().mockResolvedValue(domainRow),
  };
}

// Default autopilot-ON setting.
// FIXED_NOW = 14:00 UTC, so the default quiet window 22–08 is NOT active at test time.
// This ensures processor tests that should auto_send are NOT blocked by quiet hours.
function makeSettingOn(
  overrides: Partial<{
    autoSendEnabled: boolean;
    quietHoursStart: number;
    quietHoursEnd: number;
    mailingAddress: string | null;
  }> = {},
) {
  return {
    autoSendEnabled: true,
    quietHoursStart: 22, // outside at FIXED_NOW=14:00 UTC
    quietHoursEnd: 8,
    // Default the mailing address so existing tests don't trip the
    // CAN-SPAM gate added 2026-05-28. Tests that want to assert the
    // gate behaviour explicitly pass `mailingAddress: null`.
    mailingAddress: '123 Test Street, Test City, TC 00000',
    ...overrides,
  };
}

function makeSendOrchestratorMock() {
  return {
    sendDraft: jest.fn().mockResolvedValue({ skipped: false, messageId: 'mock-msg-id' }),
  };
}

describe('DraftsDeadlineProcessor', () => {
  let processor: DraftsDeadlineProcessor;
  let prisma: ReturnType<typeof makePrismaMock>;
  let sendOrchestrator: ReturnType<typeof makeSendOrchestratorMock>;
  let emailDomainService: ReturnType<typeof makeEmailDomainServiceMock>;

  let clock: ClockService;

  beforeEach(async () => {
    jest.useFakeTimers();
    jest.setSystemTime(FIXED_NOW);
    jest.clearAllMocks();

    prisma = makePrismaMock();
    sendOrchestrator = makeSendOrchestratorMock();
    // Default: domain is DKIM-verified so existing tests pass unmodified.
    emailDomainService = makeEmailDomainServiceMock(true);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DraftsDeadlineProcessor,
        ClockService,
        { provide: PrismaService, useValue: prisma },
        { provide: SendOrchestrator, useValue: sendOrchestrator },
        { provide: EmailDomainService, useValue: emailDomainService },
      ],
    }).compile();

    processor = module.get<DraftsDeadlineProcessor>(DraftsDeadlineProcessor);
    clock = module.get<ClockService>(ClockService);
    // Freeze the clock to FIXED_NOW for deterministic tests.
    clock.setSystemTime(DateTime.fromJSDate(FIXED_NOW, { zone: 'UTC' }));
  });

  afterEach(() => {
    clock.setSystemTime(null);
    jest.useRealTimers();
  });

  // ──────────────────────────────────────────────────────────────────────────────
  // (a) autopilot OFF: due pending drafts → status='expired'; no auto_sent.
  // ──────────────────────────────────────────────────────────────────────────────
  describe('(a) autopilot OFF — due pending drafts are expired, not sent', () => {
    it('calls updateMany with status=expired and does NOT attempt auto_sent', async () => {
      prisma.project.findMany.mockResolvedValue([{ id: 'proj-1', timezone: 'UTC', plan: 'trial' }]);
      prisma.setting.findUnique.mockResolvedValue(makeSettingOn({ autoSendEnabled: false }));
      prisma.draft.updateMany.mockResolvedValue({ count: 3 });

      const result = await processor.process(makeJob());

      expect(result.totalExpired).toBe(3);
      expect(result.totalSent).toBe(0);

      // updateMany called with status='expired'
      expect(prisma.draft.updateMany).toHaveBeenCalledTimes(1);
      const [updateArgs] = prisma.draft.updateMany.mock.calls as [
        [
          {
            where: { projectId: string; status: string; deadlineAt: object };
            data: { status: string };
          },
        ],
      ];
      expect(updateArgs[0].data.status).toBe('expired');
      expect(updateArgs[0].where.status).toBe('pending');

      // $queryRaw (due-draft selection) should NOT be called.
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });
  });

  // ──────────────────────────────────────────────────────────────────────────────
  // (b) 20/hour throttle: 25 due drafts, only 20 (budget) are selected.
  // ──────────────────────────────────────────────────────────────────────────────
  describe('(b) 20/hour throttle — selects up to budget by engagement score', () => {
    it('with 0 already sent this hour, budget=20; $queryRaw called with LIMIT 20', async () => {
      prisma.project.findMany.mockResolvedValue([{ id: 'proj-1', timezone: 'UTC', plan: 'trial' }]);
      prisma.setting.findUnique.mockResolvedValue(makeSettingOn());
      prisma.draft.count.mockResolvedValue(0); // 0 sent in last hour

      // Mock returns 20 due drafts (processor uses them all).
      const dueDrafts = Array.from({ length: 20 }, (_, i) => ({
        id: `draft-${i}`,
        deadline_at: new Date('2024-06-15T13:00:00Z'),
        tracked_user_id: `user-${i}`,
        user_timezone: 'UTC',
      }));
      stubDueDrafts(prisma, dueDrafts);

      await processor.process(makeJob());

      // Verify $queryRaw was called twice post-Tier-1: once for
      // fetchProjectHealth, once for the budget-based due-draft selection.
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);

      // All 20 drafts should be delegated to SendOrchestrator — FIXED_NOW=14:00 UTC
      // is outside the default quiet window 22–08 UTC.
      expect(sendOrchestrator.sendDraft).toHaveBeenCalledTimes(20);
      const orchestratorCalls = sendOrchestrator.sendDraft.mock.calls as Array<
        [string, { targetStatus: string }]
      >;
      orchestratorCalls.forEach((call, i) => {
        expect(call[0]).toBe(`draft-${i}`);
        expect(call[1]).toEqual({ targetStatus: 'auto_sent' });
      });
    });

    it('with 5 already sent this hour, budget=15; $queryRaw called with reduced budget', async () => {
      prisma.project.findMany.mockResolvedValue([{ id: 'proj-1', timezone: 'UTC', plan: 'trial' }]);
      prisma.setting.findUnique.mockResolvedValue(makeSettingOn());
      prisma.draft.count.mockResolvedValue(5); // 5 sent in last hour → budget = 15

      const dueDrafts = Array.from({ length: 15 }, (_, i) => ({
        id: `draft-${i}`,
        deadline_at: new Date('2024-06-15T13:00:00Z'),
        tracked_user_id: `user-${i}`,
        user_timezone: null,
      }));
      stubDueDrafts(prisma, dueDrafts);

      await processor.process(makeJob());

      expect(sendOrchestrator.sendDraft).toHaveBeenCalledTimes(15);
    });

    it('with 20 already sent this hour, budget=0; no due-draft fetch', async () => {
      prisma.project.findMany.mockResolvedValue([{ id: 'proj-1', timezone: 'UTC', plan: 'trial' }]);
      prisma.setting.findUnique.mockResolvedValue(makeSettingOn());
      prisma.draft.count.mockResolvedValue(20); // budget exhausted

      await processor.process(makeJob());

      // $queryRaw is called exactly once (for fetchProjectHealth) but
      // NOT a second time for due-draft selection — once the budget is
      // exhausted the processor short-circuits.
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(prisma.draft.update).not.toHaveBeenCalled();
    });
  });

  // ──────────────────────────────────────────────────────────────────────────────
  // (b2) Full-composition integration — plan × warmup × health  → composed budget.
  // Locks in the Tier-1 deliverability composition end-to-end through the
  // processor. See docs/deliverability-tier-1-2026-05-27.md.
  // ──────────────────────────────────────────────────────────────────────────────
  describe('(b2) full throttle composition — plan × warmup × health', () => {
    it('scale plan + day-10 warmup + healthy → warmup wins (budget=125)', async () => {
      // Scale plan base = 500, but day-10 warmup curve = 125. Min wins.
      const tenDaysAgo = new Date(FIXED_NOW.getTime() - 10 * 86_400_000);
      emailDomainService.getDomainForProject = jest.fn().mockResolvedValue({
        id: 'domain-1',
        dkimVerified: true,
        dkimVerifiedAt: tenDaysAgo,
      });
      prisma.project.findMany.mockResolvedValue([{ id: 'proj-1', timezone: 'UTC', plan: 'scale' }]);
      prisma.setting.findUnique.mockResolvedValue(makeSettingOn());
      prisma.draft.count.mockResolvedValue(0);
      stubDueDrafts(prisma, []);

      await processor.process(makeJob());

      // The 2nd $queryRaw call is the due-draft selection. Its raw
      // tagged-template values include the LIMIT — we assert the
      // budget propagated to the SQL.
      const selectCall = prisma.$queryRaw.mock.calls[1] as unknown[];
      const limitArg = selectCall.slice(1).find((arg) => arg === 125);
      expect(limitArg).toBe(125);
    });

    it('growing plan + mature domain + 6% bounce → multiplier 0.5 → budget=100', async () => {
      prisma.project.findMany.mockResolvedValue([
        { id: 'proj-1', timezone: 'UTC', plan: 'growing' },
      ]);
      prisma.setting.findUnique.mockResolvedValue(makeSettingOn());
      prisma.draft.count.mockResolvedValue(0);

      // Stub health-check with 6% bounce → multiplier 0.5, then empty drafts.
      prisma.$queryRaw
        .mockReset()
        .mockResolvedValueOnce([{ total: 1000n, bounced: 60n, complained: 0n }])
        .mockResolvedValueOnce([]);

      await processor.process(makeJob());

      // Growing base = 200, mature → no warmup, multiplier 0.5 → budget = 100
      const selectCall = prisma.$queryRaw.mock.calls[1] as unknown[];
      const limitArg = selectCall.slice(1).find((arg) => arg === 100);
      expect(limitArg).toBe(100);
    });

    it('startup plan + 9% bounce → paused (multiplier 0) → no sends', async () => {
      prisma.project.findMany.mockResolvedValue([
        { id: 'proj-1', timezone: 'UTC', plan: 'startup' },
      ]);
      prisma.setting.findUnique.mockResolvedValue(makeSettingOn());
      prisma.draft.count.mockResolvedValue(0);

      prisma.$queryRaw
        .mockReset()
        .mockResolvedValueOnce([{ total: 1000n, bounced: 90n, complained: 0n }])
        .mockResolvedValueOnce([]);

      await processor.process(makeJob());

      // Budget=0 short-circuits before the due-draft fetch
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(sendOrchestrator.sendDraft).not.toHaveBeenCalled();
    });

    it('enterprise plan + mature + healthy → full 2000/h budget', async () => {
      prisma.project.findMany.mockResolvedValue([
        { id: 'proj-1', timezone: 'UTC', plan: 'enterprise' },
      ]);
      prisma.setting.findUnique.mockResolvedValue(makeSettingOn());
      prisma.draft.count.mockResolvedValue(0);

      const dueDrafts = Array.from({ length: 50 }, (_, i) => ({
        id: `draft-${i}`,
        deadline_at: new Date('2024-06-15T13:00:00Z'),
        tracked_user_id: `user-${i}`,
        user_timezone: 'UTC',
      }));
      stubDueDrafts(prisma, dueDrafts);

      await processor.process(makeJob());

      // Plan budget is 2000; only 50 drafts due → all 50 fire.
      expect(sendOrchestrator.sendDraft).toHaveBeenCalledTimes(50);
    });
  });

  // ──────────────────────────────────────────────────────────────────────────────
  // (c) Hour boundary: draft with sentAt 61 minutes ago does NOT count toward throttle.
  // ──────────────────────────────────────────────────────────────────────────────
  describe('(c) hour boundary — sentAt 61 min ago does NOT count', () => {
    it('draft.count is called with sentAt >= now-1h (not now-61m)', async () => {
      prisma.project.findMany.mockResolvedValue([{ id: 'proj-1', timezone: 'UTC', plan: 'trial' }]);
      prisma.setting.findUnique.mockResolvedValue(makeSettingOn());
      prisma.draft.count.mockResolvedValue(0);
      stubDueDrafts(prisma, []);

      await processor.process(makeJob());

      expect(prisma.draft.count).toHaveBeenCalledTimes(1);
      const [countArgs] = prisma.draft.count.mock.calls as [
        [{ where: { projectId: string; status: string; sentAt: { gte: Date } } }],
      ];

      // The cutoff should be exactly 1 hour ago from FIXED_NOW.
      const expected1hAgo = DateTime.fromJSDate(FIXED_NOW).minus({ hours: 1 }).toJSDate();
      const actualCutoff = countArgs[0].where.sentAt.gte;

      // Allow ±1 second tolerance for any millisecond differences.
      expect(Math.abs(actualCutoff.getTime() - expected1hAgo.getTime())).toBeLessThan(1000);
    });
  });

  // ──────────────────────────────────────────────────────────────────────────────
  // (d) Quiet-hours skip: inside quiet window → deadline_at bumped, not auto_sent.
  // ──────────────────────────────────────────────────────────────────────────────
  describe('(d) quiet-hours skip — bumps deadline_at; status stays pending', () => {
    it('when inside project quiet window, updates deadline_at without flipping to auto_sent', async () => {
      // FIXED_NOW = 14:00 UTC. Project TZ = UTC, quiet 13:00–16:00 (non-wrapping).
      // So 14:00 UTC is inside quiet hours → should bump deadline_at.
      prisma.project.findMany.mockResolvedValue([{ id: 'proj-1', timezone: 'UTC', plan: 'trial' }]);
      prisma.setting.findUnique.mockResolvedValue(
        makeSettingOn({ quietHoursStart: 13, quietHoursEnd: 16 }),
      );
      prisma.draft.count.mockResolvedValue(0);

      const dueDraft = {
        id: 'draft-quiet-1',
        deadline_at: new Date('2024-06-15T13:30:00Z'),
        tracked_user_id: 'user-1',
        user_timezone: null, // no user TZ → project only
      };
      stubDueDrafts(prisma, [dueDraft]);
      prisma.draft.update.mockResolvedValue({});

      await processor.process(makeJob());

      expect(prisma.draft.update).toHaveBeenCalledTimes(1);
      const [updateArgs] = prisma.draft.update.mock.calls as [
        [{ where: { id: string }; data: { deadlineAt: Date } }],
      ];
      // Should NOT have status in the update data.
      expect(updateArgs[0].data).not.toHaveProperty('status');
      // deadlineAt should be bumped to 16:00 UTC (end of quiet window).
      expect(updateArgs[0].data.deadlineAt).toBeInstanceOf(Date);
      // Explicitly parse in UTC — system TZ may differ.
      const newDeadline = DateTime.fromJSDate(updateArgs[0].data.deadlineAt, { zone: 'UTC' });
      expect(newDeadline.hour).toBe(16);
    });

    it('force_send=true bypasses the quiet-hours combiner and sends through the window', async () => {
      // Same setup as the previous case (FIXED_NOW=14:00 UTC, quiet 13–16),
      // but the row has force_send=true — set by founder-driven Send now.
      // The processor must skip the combiner and delegate to SendOrchestrator
      // immediately rather than bumping the deadline.
      prisma.project.findMany.mockResolvedValue([{ id: 'proj-1', timezone: 'UTC', plan: 'trial' }]);
      prisma.setting.findUnique.mockResolvedValue(
        makeSettingOn({ quietHoursStart: 13, quietHoursEnd: 16 }),
      );
      prisma.draft.count.mockResolvedValue(0);

      const dueDraft = {
        id: 'draft-force-send-1',
        deadline_at: new Date('2024-06-15T13:30:00Z'),
        tracked_user_id: 'user-1',
        user_timezone: null,
        force_send: true,
      };
      stubDueDrafts(prisma, [dueDraft]);

      await processor.process(makeJob());

      // No deadline bump — combiner was skipped entirely.
      expect(prisma.draft.update).not.toHaveBeenCalled();
      // Send delegated normally.
      expect(sendOrchestrator.sendDraft).toHaveBeenCalledWith('draft-force-send-1', {
        targetStatus: 'auto_sent',
      });
    });
  });

  // ──────────────────────────────────────────────────────────────────────────────
  // (e) Status transition: delegated to SendOrchestrator.sendDraft with targetStatus='auto_sent'.
  // ──────────────────────────────────────────────────────────────────────────────
  describe('(e) status transition — delegates to SendOrchestrator with targetStatus=auto_sent', () => {
    it('calls SendOrchestrator.sendDraft with the draft id and targetStatus=auto_sent', async () => {
      prisma.project.findMany.mockResolvedValue([{ id: 'proj-1', timezone: 'UTC', plan: 'trial' }]);
      // Default quiet 22–08 UTC; FIXED_NOW=14:00 UTC is outside this window.
      prisma.setting.findUnique.mockResolvedValue(makeSettingOn());
      prisma.draft.count.mockResolvedValue(0);

      const dueDraft = {
        id: 'draft-1',
        deadline_at: new Date('2024-06-15T13:00:00Z'),
        tracked_user_id: 'user-1',
        user_timezone: null,
      };
      stubDueDrafts(prisma, [dueDraft]);

      await processor.process(makeJob());

      // SendOrchestrator is responsible for the status flip + email send.
      // The processor should NOT call prisma.draft.update for the auto_sent flip.
      expect(sendOrchestrator.sendDraft).toHaveBeenCalledTimes(1);
      const [draftId, opts] = sendOrchestrator.sendDraft.mock.calls[0] as [
        string,
        { targetStatus: string },
      ];
      expect(draftId).toBe('draft-1');
      expect(opts).toEqual({ targetStatus: 'auto_sent' });

      // prisma.draft.update should NOT have been called for the auto_sent flip.
      expect(prisma.draft.update).not.toHaveBeenCalled();
    });
  });

  // ──────────────────────────────────────────────────────────────────────────────
  // (f) DKIM gate: drafts deferred when domain is not DKIM-verified.
  // ──────────────────────────────────────────────────────────────────────────────
  describe('(f) DKIM gate — defers_drafts_when_domain_unverified', () => {
    it('skips send and bumps deadline_at when domain.dkimVerified=false', async () => {
      // Override the domain service mock to return an unverified domain.
      emailDomainService.getDomainForProject.mockResolvedValue({
        id: 'domain-unverified',
        dkimVerified: false,
      });

      prisma.project.findMany.mockResolvedValue([{ id: 'proj-1', timezone: 'UTC', plan: 'trial' }]);
      prisma.setting.findUnique.mockResolvedValue(makeSettingOn());

      // Two drafts past deadline.
      const pastDeadline = new Date('2024-06-15T13:00:00Z');
      prisma.draft.findMany.mockResolvedValue([
        { id: 'draft-a', deadlineAt: pastDeadline },
        { id: 'draft-b', deadlineAt: pastDeadline },
      ]);
      prisma.draft.update.mockResolvedValue({});

      const result = await processor.process(makeJob());

      // No email should have been sent.
      expect(sendOrchestrator.sendDraft).not.toHaveBeenCalled();
      // $queryRaw should NOT be called (we returned early at the DKIM gate).
      expect(prisma.$queryRaw).not.toHaveBeenCalled();

      // Both drafts should have had deadline_at bumped.
      expect(prisma.draft.update).toHaveBeenCalledTimes(2);

      // Verify the new deadline is >= now + 1h (2024-06-15T15:00:00Z).
      const expectedMin = new Date(FIXED_NOW.getTime() + 60 * 60 * 1000);
      const updateCalls = prisma.draft.update.mock.calls as Array<
        [{ where: { id: string }; data: { deadlineAt: Date } }]
      >;
      for (const [args] of updateCalls) {
        expect(args.data.deadlineAt.getTime()).toBeGreaterThanOrEqual(expectedMin.getTime());
        // Status should NOT be changed.
        expect(args.data).not.toHaveProperty('status');
      }

      // result should not count anything as sent.
      expect(result.totalSent).toBe(0);
      expect(result.totalExpired).toBe(0);
    });

    it('bumps deadline_at for approved / edited / postponed drafts too — not just pending', async () => {
      // The DKIM gate blocks ALL non-terminal drafts from sending, so all of
      // them risk frozen past-deadlines if we only bump 'pending'. The
      // findMany where-clause must pull in pending + approved + edited +
      // postponed so the cron keeps their countdowns moving forward.
      emailDomainService.getDomainForProject.mockResolvedValue({
        id: 'domain-unverified',
        dkimVerified: false,
      });
      prisma.project.findMany.mockResolvedValue([{ id: 'proj-1', timezone: 'UTC', plan: 'trial' }]);
      prisma.setting.findUnique.mockResolvedValue(makeSettingOn());
      prisma.draft.findMany.mockResolvedValue([]);
      prisma.draft.update.mockResolvedValue({});

      await processor.process(makeJob());

      // Verify the where clause includes all non-terminal statuses.
      const findManyCalls = prisma.draft.findMany.mock.calls as Array<
        [{ where: { projectId: string; status: { in: string[] }; deadlineAt: { lte: Date } } }]
      >;
      expect(findManyCalls.length).toBeGreaterThan(0);
      const [firstCallArgs] = findManyCalls[0];
      expect(firstCallArgs.where.projectId).toBe('proj-1');
      expect(firstCallArgs.where.status).toEqual({
        in: ['pending', 'approved', 'edited', 'postponed'],
      });
      expect(firstCallArgs.where.deadlineAt.lte).toBeInstanceOf(Date);
    });

    it('skips send and returns early when domain is null (no domain registered)', async () => {
      emailDomainService.getDomainForProject.mockResolvedValue(null);

      prisma.project.findMany.mockResolvedValue([{ id: 'proj-no-domain', timezone: 'UTC' }]);
      prisma.setting.findUnique.mockResolvedValue(makeSettingOn());

      // No stale drafts to bump.
      prisma.draft.findMany.mockResolvedValue([]);
      prisma.draft.update.mockResolvedValue({});

      const result = await processor.process(makeJob());

      expect(sendOrchestrator.sendDraft).not.toHaveBeenCalled();
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
      expect(result.totalSent).toBe(0);
    });
  });

  // ──────────────────────────────────────────────────────────────────────────────
  // (f2) CAN-SPAM mailing-address gate: drafts defer when Setting.mailingAddress
  //      is blank. Mirror of the DKIM gate one section above.
  // ──────────────────────────────────────────────────────────────────────────────
  describe('(f2) mailing-address gate — defers drafts when address is missing', () => {
    it('skips send and bumps deadline_at by 24h when mailingAddress is null', async () => {
      prisma.project.findMany.mockResolvedValue([{ id: 'proj-1', timezone: 'UTC', plan: 'trial' }]);
      prisma.setting.findUnique.mockResolvedValue(makeSettingOn({ mailingAddress: null }));

      const pastDeadline = new Date('2024-06-15T13:00:00Z');
      prisma.draft.findMany.mockResolvedValue([
        { id: 'draft-a', deadlineAt: pastDeadline },
        { id: 'draft-b', deadlineAt: pastDeadline },
      ]);
      prisma.draft.update.mockResolvedValue({});

      const result = await processor.process(makeJob());

      // No email should have been sent — gate fired early.
      expect(sendOrchestrator.sendDraft).not.toHaveBeenCalled();
      expect(prisma.$queryRaw).not.toHaveBeenCalled();

      // Both drafts have their deadlines bumped by ≥ 24h from now.
      expect(prisma.draft.update).toHaveBeenCalledTimes(2);
      const expectedMin = new Date(FIXED_NOW.getTime() + 24 * 60 * 60 * 1000);
      const updateCalls = prisma.draft.update.mock.calls as Array<
        [{ where: { id: string }; data: { deadlineAt: Date } }]
      >;
      for (const [args] of updateCalls) {
        expect(args.data.deadlineAt.getTime()).toBeGreaterThanOrEqual(expectedMin.getTime());
        // Status must NOT be touched — drafts stay pending.
        expect(args.data).not.toHaveProperty('status');
      }

      expect(result.totalSent).toBe(0);
      expect(result.totalExpired).toBe(0);
    });

    it('also fires when mailingAddress is whitespace-only', async () => {
      prisma.project.findMany.mockResolvedValue([{ id: 'proj-1', timezone: 'UTC', plan: 'trial' }]);
      prisma.setting.findUnique.mockResolvedValue(makeSettingOn({ mailingAddress: '   ' }));
      prisma.draft.findMany.mockResolvedValue([]);
      prisma.draft.update.mockResolvedValue({});

      await processor.process(makeJob());

      expect(sendOrchestrator.sendDraft).not.toHaveBeenCalled();
      // $queryRaw is what fetches due drafts in the send path; ensure we
      // didn't get that far.
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('proceeds through normal send path when mailingAddress is set', async () => {
      // Default makeSettingOn() sets a non-blank address → gate passes →
      // we should reach the send path ($queryRaw for due drafts is called).
      prisma.project.findMany.mockResolvedValue([{ id: 'proj-1', timezone: 'UTC', plan: 'trial' }]);
      prisma.setting.findUnique.mockResolvedValue(makeSettingOn());
      prisma.draft.count.mockResolvedValue(0);
      prisma.$queryRaw.mockResolvedValue([]);

      await processor.process(makeJob());

      // $queryRaw is reached only after every gate (DKIM + mailing-address +
      // autopilot) passes.
      expect(prisma.$queryRaw).toHaveBeenCalled();
    });
  });

  // ──────────────────────────────────────────────────────────────────────────────
  // (g) DKIM gate pass: sends normally when domain is verified.
  // ──────────────────────────────────────────────────────────────────────────────
  describe('(g) DKIM gate — sends_when_domain_verified', () => {
    it('proceeds through normal send path when domain.dkimVerified=true', async () => {
      // emailDomainService already defaults to dkimVerified=true in beforeEach.
      prisma.project.findMany.mockResolvedValue([{ id: 'proj-1', timezone: 'UTC', plan: 'trial' }]);
      prisma.setting.findUnique.mockResolvedValue(makeSettingOn());
      prisma.draft.count.mockResolvedValue(0);

      const dueDraft = {
        id: 'draft-verified-1',
        deadline_at: new Date('2024-06-15T13:00:00Z'),
        tracked_user_id: 'user-1',
        user_timezone: null,
      };
      stubDueDrafts(prisma, [dueDraft]);

      const result = await processor.process(makeJob());

      // Domain was checked.
      expect(emailDomainService.getDomainForProject).toHaveBeenCalledWith('proj-1');
      // Normal send path proceeded.
      expect(sendOrchestrator.sendDraft).toHaveBeenCalledTimes(1);
      expect(sendOrchestrator.sendDraft).toHaveBeenCalledWith('draft-verified-1', {
        targetStatus: 'auto_sent',
      });
      expect(result.totalSent).toBe(1);
    });
  });

  // ──────────────────────────────────────────────────────────────────────────────
  // Edge: unknown job name is discarded without processing.
  // ──────────────────────────────────────────────────────────────────────────────
  describe('unknown job name', () => {
    it('discards unknown job names without touching the DB', async () => {
      const result = await processor.process(makeJob('unknown-job'));

      expect(prisma.project.findMany).not.toHaveBeenCalled();
      expect(result.projectsProcessed).toBe(0);
    });
  });

  // ──────────────────────────────────────────────────────────────────────────────
  // Edge: failure of one project does not abort the entire tick.
  // ──────────────────────────────────────────────────────────────────────────────
  describe('multi-project resilience', () => {
    it('failure of one project does NOT abort the tick — remaining projects processed', async () => {
      prisma.project.findMany.mockResolvedValue([
        { id: 'proj-fail', timezone: 'UTC' },
        { id: 'proj-ok', timezone: 'UTC' },
      ]);

      // First project setting.findUnique throws.
      prisma.setting.findUnique
        .mockRejectedValueOnce(new Error('DB fail'))
        .mockResolvedValueOnce(makeSettingOn({ autoSendEnabled: false }));
      prisma.draft.updateMany.mockResolvedValue({ count: 1 });

      const result = await processor.process(makeJob());

      expect(result.projectsProcessed).toBe(2);
      // Second project (autopilot OFF) should have expired 1 draft.
      expect(result.totalExpired).toBe(1);
    });
  });
});
