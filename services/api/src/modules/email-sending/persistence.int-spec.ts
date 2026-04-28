import { execSync } from 'child_process';
import { PrismaClient } from '@prisma/client';

// Auto-skip when DATABASE_URL does not point to a local Postgres instance.
const dbUrl = process.env['DATABASE_URL'];
const isLocalDb =
  typeof dbUrl === 'string' && (dbUrl.includes('localhost') || dbUrl.includes('127.0.0.1'));

const describeOrSkip = dbUrl && isLocalDb ? describe : describe.skip;

describeOrSkip('EmailSendLog + Suppression persistence (requires local DATABASE_URL)', () => {
  let prisma: PrismaClient;
  let founderId: string;
  let projectId: string;
  let trackedUserId: string;
  let draftId: string;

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
    // Clean in FK-safe order (children first)
    await prisma.emailSendLog.deleteMany();
    await prisma.suppression.deleteMany();
    await prisma.draftEditAudit.deleteMany();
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
      data: { email: 'persistence-test@example.com' },
    });
    founderId = founder.id;

    const project = await prisma.project.create({
      data: { founderId, name: 'Persistence Test Project', timezone: 'UTC' },
    });
    projectId = project.id;

    const trackedUser = await prisma.trackedUser.create({
      data: { projectId, externalUserId: 'persist-user-1', email: 'user@example.com' },
    });
    trackedUserId = trackedUser.id;

    const draft = await prisma.draft.create({
      data: {
        projectId,
        trackedUserId,
        triggerRule: 'welcome',
        status: 'pending',
      },
    });
    draftId = draft.id;
  });

  afterEach(async () => {
    await prisma.emailSendLog.deleteMany();
    await prisma.suppression.deleteMany();
    await prisma.draftEditAudit.deleteMany();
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

  // ── Test 1: EmailSendLog 1:1 with Draft ────────────────────────────────────

  it('creates EmailSendLog tied to a Draft and enforces 1:1 (duplicate draftId throws)', async () => {
    const logData = {
      projectId,
      draftId,
      trackedUserId,
      toEmail: 'user@example.com',
      status: 'sent' as const,
      prompt: { messages: [{ role: 'user', content: 'Write a welcome email.' }] },
      retrievedChunks: [{ id: 'chunk-1', content: 'Pricing info.' }],
      llmReasoning: 'User just signed up; sending welcome email.',
      confidenceScore: 0.92,
      sentAt: new Date(),
    };

    const log = await prisma.emailSendLog.create({ data: logData });

    expect(log.id).toBeDefined();
    expect(log.draftId).toBe(draftId);
    expect(log.status).toBe('sent');
    expect(log.confidenceScore).toBe(0.92);

    // Second insert with same draftId must fail (unique constraint on draft_id).
    await expect(
      prisma.emailSendLog.create({
        data: { ...logData, toEmail: 'other@example.com', sentAt: new Date() },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  // ── Test 2: Suppression composite unique + citext casing ───────────────────

  it('treats Foo@Example.COM and foo@example.com as the same suppression row (citext)', async () => {
    await prisma.suppression.create({
      data: {
        projectId,
        emailLower: 'Foo@Example.COM',
        status: 'unsubscribe',
        source: 'user-request',
      },
    });

    // Same address in different case must fail with P2002.
    await expect(
      prisma.suppression.create({
        data: {
          projectId,
          emailLower: 'foo@example.com',
          status: 'unsubscribe',
          source: 'duplicate-attempt',
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });

    // Confirm only one row exists.
    const count = await prisma.suppression.count({ where: { projectId } });
    expect(count).toBe(1);
  });

  // ── Test 3: Cascade delete — Project removal removes EmailSendLog + Suppression ──

  it('cascade delete of Project removes dependent EmailSendLog and Suppression rows', async () => {
    await prisma.emailSendLog.create({
      data: {
        projectId,
        draftId,
        trackedUserId,
        toEmail: 'user@example.com',
        status: 'sent',
        prompt: { system: 'You are an email assistant.' },
        retrievedChunks: [],
        llmReasoning: 'Cascade delete test.',
        confidenceScore: 0.8,
        sentAt: new Date(),
      },
    });

    await prisma.suppression.create({
      data: {
        projectId,
        emailLower: 'bounce@example.com',
        status: 'hard_bounce',
      },
    });

    // Verify rows exist.
    expect(await prisma.emailSendLog.count({ where: { projectId } })).toBe(1);
    expect(await prisma.suppression.count({ where: { projectId } })).toBe(1);

    // Delete the project — cascades must clean up all children.
    await prisma.project.delete({ where: { id: projectId } });

    expect(await prisma.emailSendLog.count({ where: { projectId } })).toBe(0);
    expect(await prisma.suppression.count({ where: { projectId } })).toBe(0);
  });
});
