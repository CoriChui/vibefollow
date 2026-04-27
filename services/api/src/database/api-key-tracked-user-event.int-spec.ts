import { execSync } from 'child_process';
import { PrismaClient } from '@prisma/client';

const dbUrl = process.env['DATABASE_URL'];
const isLocalDb =
  typeof dbUrl === 'string' && (dbUrl.includes('localhost') || dbUrl.includes('127.0.0.1'));

const describeOrSkip = dbUrl && isLocalDb ? describe : describe.skip;

describeOrSkip(
  'ApiKey + TrackedUser + Event schema integration (requires local DATABASE_URL)',
  () => {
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
      await prisma.event.deleteMany();
      await prisma.trackedUser.deleteMany();
      await prisma.apiKey.deleteMany();
      await prisma.project.deleteMany();
      await prisma.founder.deleteMany();

      // Create a base founder + projects for each test
      const founder = await prisma.founder.create({
        data: { email: 'integration-test@example.com' },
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
      await prisma.event.deleteMany();
      await prisma.trackedUser.deleteMany();
      await prisma.apiKey.deleteMany();
      await prisma.project.deleteMany();
      await prisma.founder.deleteMany();
    });

    // ─── ApiKey ───────────────────────────────────────────────────────────────

    it('inserts an ApiKey and verifies defaults (status=active, revokedAt=null, createdAt set)', async () => {
      const apiKey = await prisma.apiKey.create({
        data: {
          projectId,
          name: 'Test Key',
          keyHash: 'hash-abc-001',
          last4: 'ab01',
        },
      });

      expect(apiKey.id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      );
      expect(apiKey.status).toBe('active');
      expect(apiKey.revokedAt).toBeNull();
      expect(apiKey.createdAt).not.toBeNull();
      expect(apiKey.projectId).toBe(projectId);
    });

    it('enforces unique key_hash: second insert with same key_hash throws', async () => {
      await prisma.apiKey.create({
        data: {
          projectId,
          name: 'Key One',
          keyHash: 'hash-duplicate',
          last4: 'dup1',
        },
      });

      await expect(
        prisma.apiKey.create({
          data: {
            projectId,
            name: 'Key Two',
            keyHash: 'hash-duplicate',
            last4: 'dup2',
          },
        }),
      ).rejects.toThrow();
    });

    it('cascades ON DELETE: deleting project removes its ApiKey rows', async () => {
      await prisma.apiKey.create({
        data: {
          projectId,
          name: 'Cascade Key',
          keyHash: 'hash-cascade-001',
          last4: 'ca01',
        },
      });

      await prisma.project.delete({ where: { id: projectId } });

      const remaining = await prisma.apiKey.findMany({ where: { projectId } });
      expect(remaining).toHaveLength(0);
    });

    // ─── TrackedUser ──────────────────────────────────────────────────────────

    it('inserts a TrackedUser and verifies defaults (traits={}, lifecycleStage=signed_up, engagementScore=0, createdAt+updatedAt set)', async () => {
      const user = await prisma.trackedUser.create({
        data: {
          projectId,
          externalUserId: 'ext-user-001',
        },
      });

      expect(user.id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      );
      expect(user.traits).toEqual({});
      expect(user.lifecycleStage).toBe('signed_up');
      expect(user.engagementScore).toBe(0);
      expect(user.createdAt).not.toBeNull();
      expect(user.updatedAt).not.toBeNull();
      expect(user.lastEventAt).toBeNull();
    });

    it('enforces unique (project_id, external_user_id): same externalUserId in same project throws', async () => {
      await prisma.trackedUser.create({
        data: { projectId, externalUserId: 'ext-shared-user' },
      });

      await expect(
        prisma.trackedUser.create({
          data: { projectId, externalUserId: 'ext-shared-user' },
        }),
      ).rejects.toThrow();
    });

    it('allows same externalUserId under a different project', async () => {
      await prisma.trackedUser.create({
        data: { projectId, externalUserId: 'ext-cross-project' },
      });

      const altUser = await prisma.trackedUser.create({
        data: { projectId: altProjectId, externalUserId: 'ext-cross-project' },
      });

      expect(altUser.projectId).toBe(altProjectId);
      expect(altUser.externalUserId).toBe('ext-cross-project');
    });

    // ─── Event ────────────────────────────────────────────────────────────────

    it('inserts an Event and verifies defaults (properties={}, receivedAt set, occurredAt as provided)', async () => {
      const user = await prisma.trackedUser.create({
        data: { projectId, externalUserId: 'ext-event-user' },
      });

      const occurredAt = new Date('2024-06-15T12:00:00Z');

      const event = await prisma.event.create({
        data: {
          trackedUserId: user.id,
          projectId,
          name: 'page_viewed',
          occurredAt,
        },
      });

      expect(event.id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      );
      expect(event.properties).toEqual({});
      expect(event.receivedAt).not.toBeNull();
      expect(event.occurredAt.toISOString()).toBe(occurredAt.toISOString());
    });

    it('cascades ON DELETE: deleting TrackedUser removes their Event rows', async () => {
      const user = await prisma.trackedUser.create({
        data: { projectId, externalUserId: 'ext-cascade-event-user' },
      });

      await prisma.event.create({
        data: {
          trackedUserId: user.id,
          projectId,
          name: 'sign_up',
          occurredAt: new Date(),
        },
      });

      await prisma.trackedUser.delete({ where: { id: user.id } });

      const remaining = await prisma.event.findMany({ where: { trackedUserId: user.id } });
      expect(remaining).toHaveLength(0);
    });
  },
);
