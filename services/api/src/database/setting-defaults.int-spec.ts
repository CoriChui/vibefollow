import { execSync } from 'child_process';
import { PrismaClient } from '@prisma/client';

// Auto-skip when DATABASE_URL does not point to a local Postgres instance.
const dbUrl = process.env['DATABASE_URL'];
const isLocalDb =
  typeof dbUrl === 'string' && (dbUrl.includes('localhost') || dbUrl.includes('127.0.0.1'));

const describeOrSkip = dbUrl && isLocalDb ? describe : describe.skip;

describeOrSkip('Setting defaults integration (requires local DATABASE_URL)', () => {
  let prisma: PrismaClient;
  let founderId: string;
  let projectId: string;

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
    // Clean up in FK-safe order before each test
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
      data: { email: 'setting-defaults-test@example.com' },
    });
    founderId = founder.id;

    const project = await prisma.project.create({
      data: { founderId, name: 'Setting Defaults Test Project', timezone: 'UTC' },
    });
    projectId = project.id;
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

  it('inserts a Setting with only { projectId } and asserts all column defaults', async () => {
    const setting = await prisma.setting.create({
      data: { projectId },
    });

    // Core identity
    expect(setting.projectId).toBe(projectId);

    // REQ-051: autopilot ON by default
    expect(setting.autoSendEnabled).toBe(true);

    // REQ-051 / REQ-052: deadline default flipped to 3h for new rows
    expect(setting.deadlineHours).toBe(3);

    // REQ-053: quiet hours defaults
    expect(setting.quietHoursStart).toBe(22);
    expect(setting.quietHoursEnd).toBe(8);

    // frequencyPreset default
    expect(setting.frequencyPreset).toBe('balanced');

    // New nullable envelope columns — must default to null
    expect(setting.fromAddress).toBeNull();
    expect(setting.replyTo).toBeNull();
    expect(setting.smtpCredentialsEncrypted).toBeNull();
  });

  it('stores explicit values for new columns', async () => {
    const setting = await prisma.setting.create({
      data: {
        projectId,
        autoSendEnabled: false,
        fromAddress: 'noreply@acme.com',
        replyTo: 'support@acme.com',
        smtpCredentialsEncrypted: Buffer.from('ciphertext'),
      },
    });

    expect(setting.autoSendEnabled).toBe(false);
    expect(setting.fromAddress).toBe('noreply@acme.com');
    expect(setting.replyTo).toBe('support@acme.com');
    expect(setting.smtpCredentialsEncrypted).toEqual(Buffer.from('ciphertext'));
  });
});
