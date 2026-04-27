import { execSync } from 'child_process';
import { PrismaClient } from '@prisma/client';

const dbUrl = process.env['DATABASE_URL'];
const isLocalDb =
  typeof dbUrl === 'string' && (dbUrl.includes('localhost') || dbUrl.includes('127.0.0.1'));

const describeOrSkip = dbUrl && isLocalDb ? describe : describe.skip;

describeOrSkip('Founder + Project schema integration (requires local DATABASE_URL)', () => {
  let prisma: PrismaClient;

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

  afterEach(async () => {
    // Clean up in FK-safe order
    await prisma.project.deleteMany();
    await prisma.founder.deleteMany();
  });

  it('inserts a Founder and verifies defaults', async () => {
    const founder = await prisma.founder.create({
      data: {
        email: 'test-defaults@example.com',
      },
    });

    expect(founder.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(founder.status).toBe('active');
    expect(founder.createdAt).not.toBeNull();
    expect(founder.updatedAt).not.toBeNull();
    expect(founder.passwordHash).toBeNull();
    expect(founder.googleSub).toBeNull();
  });

  it('inserts a Project owned by a Founder and verifies FK and defaults', async () => {
    const founder = await prisma.founder.create({
      data: { email: 'project-owner@example.com' },
    });

    const project = await prisma.project.create({
      data: {
        founderId: founder.id,
        name: 'Test Project',
        timezone: 'America/New_York',
      },
    });

    expect(project.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(project.founderId).toBe(founder.id);
    expect(project.status).toBe('active');
    expect(project.createdAt).not.toBeNull();
    expect(project.timezone).toBe('America/New_York');
  });

  it('enforces unique email constraint', async () => {
    await prisma.founder.create({ data: { email: 'unique-email@example.com' } });

    await expect(
      prisma.founder.create({ data: { email: 'unique-email@example.com' } }),
    ).rejects.toThrow();
  });

  it('enforces unique google_sub when set', async () => {
    await prisma.founder.create({
      data: { email: 'google-sub-1@example.com', googleSub: 'google-oauth2|abc123' },
    });

    await expect(
      prisma.founder.create({
        data: { email: 'google-sub-2@example.com', googleSub: 'google-oauth2|abc123' },
      }),
    ).rejects.toThrow();
  });

  it('cascades delete: removing Founder removes their Projects', async () => {
    const founder = await prisma.founder.create({
      data: { email: 'cascade-test@example.com' },
    });

    await prisma.project.create({
      data: {
        founderId: founder.id,
        name: 'Cascade Project',
        timezone: 'UTC',
      },
    });

    await prisma.founder.delete({ where: { id: founder.id } });

    const orphanedProjects = await prisma.project.findMany({
      where: { founderId: founder.id },
    });
    expect(orphanedProjects).toHaveLength(0);
  });
});
