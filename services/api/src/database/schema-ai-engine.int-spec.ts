import { execSync } from 'child_process';
import { PrismaClient } from '@prisma/client';
import { DateTime } from 'luxon';

const dbUrl = process.env['DATABASE_URL'];
const isLocalDb =
  typeof dbUrl === 'string' && (dbUrl.includes('localhost') || dbUrl.includes('127.0.0.1'));

const describeOrSkip = dbUrl && isLocalDb ? describe : describe.skip;

describeOrSkip('AI Engine schema integration (requires local DATABASE_URL)', () => {
  let prisma: PrismaClient;
  let founderId: string;
  let projectId: string;
  let trackedUserId: string;

  beforeAll(async () => {
    execSync('pnpm --filter @ai-revenue-manager/api db:migrate:deploy', {
      stdio: 'inherit',
      cwd: process.cwd(),
    });

    prisma = new PrismaClient();
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  beforeEach(async () => {
    // Clean up in FK-safe order
    await prisma.triggerRuleRun.deleteMany();
    await prisma.draft.deleteMany();
    await prisma.setting.deleteMany();
    await prisma.knowledgeChunk.deleteMany();
    await prisma.knowledgeSource.deleteMany();
    await prisma.keyAction.deleteMany();
    await prisma.event.deleteMany();
    await prisma.trackedUser.deleteMany();
    await prisma.apiKey.deleteMany();
    await prisma.productFacts.deleteMany();
    await prisma.project.deleteMany();
    await prisma.founder.deleteMany();

    const founder = await prisma.founder.create({
      data: { email: 'ai-engine-schema-test@example.com' },
    });
    founderId = founder.id;

    const project = await prisma.project.create({
      data: { founderId, name: 'AI Engine Test Project', timezone: 'UTC' },
    });
    projectId = project.id;

    const trackedUser = await prisma.trackedUser.create({
      data: {
        projectId,
        externalUserId: 'ext-user-001',
        email: 'user@example.com',
      },
    });
    trackedUserId = trackedUser.id;
  });

  afterEach(async () => {
    await prisma.triggerRuleRun.deleteMany();
    await prisma.draft.deleteMany();
    await prisma.setting.deleteMany();
    await prisma.knowledgeChunk.deleteMany();
    await prisma.knowledgeSource.deleteMany();
    await prisma.keyAction.deleteMany();
    await prisma.event.deleteMany();
    await prisma.trackedUser.deleteMany();
    await prisma.apiKey.deleteMany();
    await prisma.productFacts.deleteMany();
    await prisma.project.deleteMany();
    await prisma.founder.deleteMany();
  });

  // -------------------------------------------------------------------------
  // Setting
  // -------------------------------------------------------------------------

  describe('Setting', () => {
    it('inserts a Setting with all defaults and asserts them', async () => {
      const setting = await prisma.setting.create({
        data: { projectId },
      });

      expect(setting.id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      );
      expect(setting.projectId).toBe(projectId);
      expect(setting.frequencyPreset).toBe('balanced');
      // Schema default was reduced from 24h to 3h (autopilot tightening).
      expect(setting.deadlineHours).toBe(3);
      expect(setting.quietHoursStart).toBe(22);
      expect(setting.quietHoursEnd).toBe(8);
      expect(setting.createdAt).not.toBeNull();
      expect(setting.updatedAt).not.toBeNull();
    });

    it('enforces unique constraint: second Setting for same project throws', async () => {
      await prisma.setting.create({ data: { projectId } });

      await expect(prisma.setting.create({ data: { projectId } })).rejects.toThrow();
    });

    it('stores a non-default frequencyPreset', async () => {
      const setting = await prisma.setting.create({
        data: { projectId, frequencyPreset: 'aggressive' },
      });
      expect(setting.frequencyPreset).toBe('aggressive');
    });
  });

  // -------------------------------------------------------------------------
  // Draft
  // -------------------------------------------------------------------------

  describe('Draft', () => {
    it('inserts a pending Draft with a future deadline_at and reads it back', async () => {
      const deadlineAt = DateTime.utc().plus({ hours: 24 }).toJSDate();

      const draft = await prisma.draft.create({
        data: {
          projectId,
          trackedUserId,
          triggerRule: 'welcome',
          deadlineAt,
        },
      });

      expect(draft.id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      );
      expect(draft.status).toBe('pending');
      expect(draft.triggerRule).toBe('welcome');
      expect(draft.projectId).toBe(projectId);
      expect(draft.trackedUserId).toBe(trackedUserId);
      expect(draft.escalateToHuman).toBe(false);
      expect(draft.subject).toBeNull();
      expect(draft.bodyHtml).toBeNull();
      expect(draft.deadlineAt).not.toBeNull();
      // Deadline should be in the future
      expect(draft.deadlineAt!.getTime()).toBeGreaterThan(Date.now());
    });

    it('inserts a Draft with full content and escalation fields', async () => {
      const draft = await prisma.draft.create({
        data: {
          projectId,
          trackedUserId,
          triggerRule: 'at_risk_winback',
          subject: 'We miss you',
          bodyHtml: '<p>Come back!</p>',
          bodyText: 'Come back and see what is new.',
          ctaText: 'Re-activate',
          ctaUrl: 'https://example.com/reactivate',
          reasoning: 'User has been inactive for 30 days.',
          confidence: 0.55,
          escalateToHuman: true,
          escalationReason: 'Confidence below threshold.',
          status: 'escalated',
        },
      });

      expect(draft.status).toBe('escalated');
      expect(draft.confidence).toBe(0.55);
      expect(draft.escalateToHuman).toBe(true);
      expect(draft.escalationReason).toBe('Confidence below threshold.');
      expect(draft.ctaUrl).toBe('https://example.com/reactivate');
    });

    it('cascades ON DELETE from Project → Draft', async () => {
      await prisma.draft.create({
        data: { projectId, trackedUserId, triggerRule: 'welcome' },
      });

      await prisma.project.delete({ where: { id: projectId } });

      const remaining = await prisma.draft.findMany({ where: { projectId } });
      expect(remaining).toHaveLength(0);
    });
  });

  // -------------------------------------------------------------------------
  // TriggerRuleRun
  // -------------------------------------------------------------------------

  describe('TriggerRuleRun', () => {
    it('inserts a TriggerRuleRun in scheduled status and transitions to completed', async () => {
      const run = await prisma.triggerRuleRun.create({
        data: {
          projectId,
          status: 'scheduled',
        },
      });

      expect(run.id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      );
      expect(run.status).toBe('scheduled');
      expect(run.draftsEmitted).toBe(0);
      expect(run.finishedAt).toBeNull();
      expect(run.errorMessage).toBeNull();

      // Transition to completed
      const finishedAt = new Date();
      const updated = await prisma.triggerRuleRun.update({
        where: { id: run.id },
        data: {
          status: 'completed',
          draftsEmitted: 3,
          finishedAt,
        },
      });

      expect(updated.status).toBe('completed');
      expect(updated.draftsEmitted).toBe(3);
      expect(updated.finishedAt).not.toBeNull();
    });

    it('inserts a TriggerRuleRun with failed status and error message', async () => {
      const run = await prisma.triggerRuleRun.create({
        data: {
          projectId,
          status: 'failed',
          errorMessage: 'Unexpected error during rule evaluation.',
          finishedAt: new Date(),
        },
      });

      expect(run.status).toBe('failed');
      expect(run.errorMessage).toBe('Unexpected error during rule evaluation.');
    });

    it('cascades ON DELETE from Project → TriggerRuleRun', async () => {
      await prisma.triggerRuleRun.create({ data: { projectId } });

      await prisma.project.delete({ where: { id: projectId } });

      const remaining = await prisma.triggerRuleRun.findMany({ where: { projectId } });
      expect(remaining).toHaveLength(0);
    });
  });

  // -------------------------------------------------------------------------
  // TrackedUser.manuallyDisabled
  // -------------------------------------------------------------------------

  describe('TrackedUser.manuallyDisabled', () => {
    it('defaults to false for a new TrackedUser', async () => {
      const user = await prisma.trackedUser.findUniqueOrThrow({
        where: { id: trackedUserId },
      });
      expect(user.manuallyDisabled).toBe(false);
    });

    it('can be set to true', async () => {
      const updated = await prisma.trackedUser.update({
        where: { id: trackedUserId },
        data: { manuallyDisabled: true },
      });
      expect(updated.manuallyDisabled).toBe(true);
    });
  });
});
