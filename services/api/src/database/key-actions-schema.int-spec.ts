import { execSync } from 'child_process';
import { PrismaClient } from '@prisma/client';

const dbUrl = process.env['DATABASE_URL'];
const isLocalDb =
  typeof dbUrl === 'string' && (dbUrl.includes('localhost') || dbUrl.includes('127.0.0.1'));

const describeOrSkip = dbUrl && isLocalDb ? describe : describe.skip;

describeOrSkip('KeyAction schema integration (requires local DATABASE_URL)', () => {
  let prisma: PrismaClient;
  let founderId: string;
  let projectId: string;
  let altProjectId: string;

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
    await prisma.keyAction.deleteMany();
    await prisma.event.deleteMany();
    await prisma.trackedUser.deleteMany();
    await prisma.apiKey.deleteMany();
    await prisma.project.deleteMany();
    await prisma.founder.deleteMany();

    // Create a base founder + projects for each test
    const founder = await prisma.founder.create({
      data: { email: 'key-action-test@example.com' },
    });
    founderId = founder.id;

    const project = await prisma.project.create({
      data: { founderId, name: 'Test Project', timezone: 'UTC' },
    });
    projectId = project.id;

    const altProject = await prisma.project.create({
      data: { founderId, name: 'Alt Project', timezone: 'UTC' },
    });
    altProjectId = altProject.id;
  });

  afterEach(async () => {
    // Final clean-up in FK-safe order
    await prisma.keyAction.deleteMany();
    await prisma.event.deleteMany();
    await prisma.trackedUser.deleteMany();
    await prisma.apiKey.deleteMany();
    await prisma.project.deleteMany();
    await prisma.founder.deleteMany();
  });

  it('inserts a KeyAction and verifies defaults (eventNames=[], requiredCount=1, weight=1, position=0, isConversion=false, createdAt set)', async () => {
    const keyAction = await prisma.keyAction.create({
      data: {
        projectId,
        name: 'signup_completed',
      },
    });

    expect(keyAction.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(keyAction.eventNames).toEqual([]);
    expect(keyAction.requiredCount).toBe(1);
    expect(keyAction.weight).toBe(1);
    expect(keyAction.position).toBe(0);
    expect(keyAction.isConversion).toBe(false);
    expect(keyAction.createdAt).not.toBeNull();
    expect(keyAction.updatedAt).not.toBeNull();
    expect(keyAction.projectId).toBe(projectId);
  });

  it('enforces unique (project_id, name) within a project: second insert with same name under same project throws', async () => {
    await prisma.keyAction.create({
      data: {
        projectId,
        name: 'duplicate_action',
      },
    });

    await expect(
      prisma.keyAction.create({
        data: {
          projectId,
          name: 'duplicate_action',
        },
      }),
    ).rejects.toThrow();
  });

  it('allows same name under a different project', async () => {
    await prisma.keyAction.create({
      data: {
        projectId,
        name: 'shared_action_name',
      },
    });

    const altAction = await prisma.keyAction.create({
      data: {
        projectId: altProjectId,
        name: 'shared_action_name',
      },
    });

    expect(altAction.projectId).toBe(altProjectId);
    expect(altAction.name).toBe('shared_action_name');
  });

  it('inserts with non-empty eventNames array and reads back the array', async () => {
    const eventNames = ['page_viewed', 'button_clicked', 'form_submitted'];

    const keyAction = await prisma.keyAction.create({
      data: {
        projectId,
        name: 'multi_event_action',
        eventNames,
      },
    });

    expect(keyAction.eventNames).toEqual(eventNames);
  });

  it('cascades ON DELETE: deleting project removes its KeyAction rows', async () => {
    await prisma.keyAction.create({
      data: {
        projectId,
        name: 'cascade_test_action',
      },
    });

    await prisma.project.delete({ where: { id: projectId } });

    const remaining = await prisma.keyAction.findMany({ where: { projectId } });
    expect(remaining).toHaveLength(0);
  });
});
