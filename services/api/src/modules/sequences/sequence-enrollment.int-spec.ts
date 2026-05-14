/**
 * sequence-enrollment.int-spec.ts
 *
 * Integration tests for SequenceEnrollment schema constraints.
 * Requires a live Postgres database (DATABASE_URL env var).
 * Skipped when DATABASE_URL is absent (CI without DB sidecar, unit-test runs).
 *
 * Run explicitly:
 *   DATABASE_URL=postgres://... pnpm --filter ./services/api test:int
 */

import { PrismaClient } from '@prisma/client';

const DB_AVAILABLE = Boolean(process.env.DATABASE_URL);
const describeIf = DB_AVAILABLE ? describe : describe.skip;

describeIf('SequenceEnrollment — schema constraint round-trips', () => {
  let prisma: PrismaClient;

  // Seed IDs — generated deterministically so tear-down is predictable.
  const projectId = '00000000-0000-0000-0000-000000000001';
  const founderId = '00000000-0000-0000-0000-000000000002';
  const sequenceId = '00000000-0000-0000-0000-000000000003';
  const sequenceId2 = '00000000-0000-0000-0000-000000000004';
  const trackedUserId = '00000000-0000-0000-0000-000000000005';

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();

    // Minimal seed: founder → project → sequence × 2 → tracked_user.
    await prisma.$executeRaw`
      INSERT INTO users (id, email, status, created_at, updated_at)
      VALUES (${founderId}::uuid, 'int-test@example.com', 'active', now(), now())
      ON CONFLICT (id) DO NOTHING;
    `;
    await prisma.$executeRaw`
      INSERT INTO projects (id, founder_id, name, timezone, status, created_at, updated_at)
      VALUES (${projectId}::uuid, ${founderId}::uuid, 'Int Test Project', 'UTC', 'active', now(), now())
      ON CONFLICT (id) DO NOTHING;
    `;
    await prisma.$executeRaw`
      INSERT INTO sequences (id, project_id, name, status, exit_on_reply, created_at, updated_at)
      VALUES
        (${sequenceId}::uuid,  ${projectId}::uuid, 'Seq A', 'active', true, now(), now()),
        (${sequenceId2}::uuid, ${projectId}::uuid, 'Seq B', 'active', true, now(), now())
      ON CONFLICT (id) DO NOTHING;
    `;
    await prisma.$executeRaw`
      INSERT INTO tracked_users (id, project_id, external_user_id, lifecycle_stage, engagement_score, traits, created_at, updated_at)
      VALUES (${trackedUserId}::uuid, ${projectId}::uuid, 'ext-user-001', 'signed_up', 0, '{}', now(), now())
      ON CONFLICT (id) DO NOTHING;
    `;
  });

  afterAll(async () => {
    // Clean up in reverse FK order.
    await prisma.$executeRaw`
      DELETE FROM sequence_enrollments
      WHERE tracked_user_id = ${trackedUserId}::uuid;
    `;
    await prisma.$executeRaw`
      DELETE FROM tracked_users WHERE id = ${trackedUserId}::uuid;
    `;
    await prisma.$executeRaw`
      DELETE FROM sequences WHERE project_id = ${projectId}::uuid;
    `;
    await prisma.$executeRaw`
      DELETE FROM projects WHERE id = ${projectId}::uuid;
    `;
    await prisma.$executeRaw`
      DELETE FROM users WHERE id = ${founderId}::uuid;
    `;
    await prisma.$disconnect();
  });

  afterEach(async () => {
    await prisma.$executeRaw`
      DELETE FROM sequence_enrollments
      WHERE tracked_user_id = ${trackedUserId}::uuid;
    `;
  });

  it('inserts a single active enrollment with correct projectId', async () => {
    await prisma.sequenceEnrollment.create({
      data: {
        sequenceId,
        trackedUserId,
        projectId,
        currentStep: 0,
      },
    });

    const row = await prisma.sequenceEnrollment.findFirst({
      where: { sequenceId, trackedUserId },
    });

    expect(row).not.toBeNull();
    expect(row!.projectId).toBe(projectId);
    expect(row!.exitedAt).toBeNull();
  });

  it('raises P2002 when inserting a second active enrollment for same (projectId, trackedUserId)', async () => {
    // First enrollment — active (exitedAt IS NULL).
    await prisma.sequenceEnrollment.create({
      data: {
        sequenceId,
        trackedUserId,
        projectId,
        currentStep: 0,
      },
    });

    // Second enrollment in a DIFFERENT sequence but same project + user — violates partial unique.
    await expect(
      prisma.sequenceEnrollment.create({
        data: {
          sequenceId: sequenceId2,
          trackedUserId,
          projectId,
          currentStep: 0,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('allows a new active enrollment after the prior one is exited', async () => {
    // Create and immediately exit the first enrollment.
    const first = await prisma.sequenceEnrollment.create({
      data: {
        sequenceId,
        trackedUserId,
        projectId,
        currentStep: 0,
      },
    });

    await prisma.sequenceEnrollment.update({
      where: { id: first.id },
      data: { exitedAt: new Date(), exitReason: 'completed' },
    });

    // Now a new active enrollment in sequenceId2 must succeed.
    const second = await prisma.sequenceEnrollment.create({
      data: {
        sequenceId: sequenceId2,
        trackedUserId,
        projectId,
        currentStep: 0,
      },
    });

    expect(second.exitedAt).toBeNull();
    expect(second.projectId).toBe(projectId);
  });

  it('sweeper-supporting index exists on sequence_enrollments (project_id, exited_at)', async () => {
    // At test-data scale (a handful of rows) the planner correctly prefers
    // a sequential scan over the composite index — the index plan only
    // pays off in production. The durable assertion is that the index
    // exists at all, which guarantees the planner CAN use it once the
    // table grows. See knowledge-rag.service.int-spec.ts for the same
    // pattern + rationale.
    const rows = await prisma.$queryRawUnsafe<Array<{ indexname: string; indexdef: string }>>(
      `SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'sequence_enrollments'`,
    );
    const hasIndex = rows.some(
      (r) => r.indexdef.includes('project_id') && r.indexdef.includes('exited_at'),
    );
    expect(hasIndex).toBe(true);
  });
});
