/**
 * Migration round-trip integration test: 0013_email_domains_and_drop_smtp.
 *
 * Verifies:
 *   1. The `domains` table exists and its FK to `projects` works correctly.
 *   2. Domain row carries the expected defaults (status=pending_dns, dkimVerified=false, etc.)
 *   3. The dropped `settings.smtp_credentials_encrypted` column is gone.
 *   4. The dropped `settings.from_address` column is gone.
 *
 * Auto-skipped when DATABASE_URL is absent or points to a non-local Postgres instance
 * (CI must provide a real DATABASE_URL in the test job to run these).
 *
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { execSync } from 'child_process';
import { Client } from 'pg';
import { PrismaClient } from '@prisma/client';

const dbUrl = process.env['DATABASE_URL'];
const isLocalDb =
  typeof dbUrl === 'string' && (dbUrl.includes('localhost') || dbUrl.includes('127.0.0.1'));

const describeOrSkip = dbUrl && isLocalDb ? describe : describe.skip;

describeOrSkip('Migration 0013 email_domains_and_drop_smtp (requires local DATABASE_URL)', () => {
  let prisma: PrismaClient;
  let pgClient: Client;
  let founderId: string;
  let projectId: string;

  beforeAll(async () => {
    // Apply pending migrations (idempotent).
    execSync('pnpm --filter @ai-revenue-manager/api db:migrate:deploy', {
      stdio: 'inherit',
      cwd: process.cwd(),
    });

    prisma = new PrismaClient();
    await prisma.$connect();

    pgClient = new Client({ connectionString: dbUrl as string });
    await pgClient.connect();
  });

  afterAll(async () => {
    await pgClient.end();
    await prisma?.$disconnect();
  });

  beforeEach(async () => {
    // Clean up in FK-safe order.
    await prisma.domain.deleteMany();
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
      data: { email: 'domains-migration-test@example.com' },
    });
    founderId = founder.id;

    const project = await prisma.project.create({
      data: { founderId, name: 'Domain Migration Test', timezone: 'UTC' },
    });
    projectId = project.id;
  });

  afterEach(async () => {
    await prisma.domain.deleteMany();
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

  // ── Test 1: domains table FK to projects ──────────────────────────────────

  it('creates a Domain row with FK to projects and asserts defaults', async () => {
    const domain = await prisma.domain.create({
      data: {
        projectId,
        name: 'acme.io',
      },
    });

    expect(domain.projectId).toBe(projectId);
    expect(domain.name).toBe('acme.io');
    expect(domain.dkimVerified).toBe(false);
    expect(domain.transientSendActive).toBe(true);
    expect(domain.status).toBe('pending_dns');
    expect(domain.signaturePendingDelete).toBe(false);
    expect(domain.postmarkDomainId).toBeNull();
    expect(domain.postmarkSignatureId).toBeNull();
    expect(domain.dkimVerifiedAt).toBeNull();
    expect(domain.dkimHost).toBeNull();
    expect(domain.dkimTextValue).toBeNull();
    expect(domain.returnPathCnameValue).toBeNull();
  });

  // ── Test 2: 1:1 UNIQUE constraint on (project_id) ─────────────────────────

  it('rejects a second domain for the same project (UNIQUE constraint)', async () => {
    await prisma.domain.create({
      data: { projectId, name: 'acme.io' },
    });

    await expect(
      prisma.domain.create({
        data: { projectId, name: 'acme2.io' },
      }),
    ).rejects.toThrow();
  });

  // ── Test 3: ON DELETE CASCADE from projects → domains ─────────────────────

  it('deletes the Domain row when the parent Project is deleted (ON DELETE CASCADE)', async () => {
    await prisma.domain.create({
      data: { projectId, name: 'acme.io' },
    });

    // Delete parent; should cascade to domain.
    await prisma.project.delete({ where: { id: projectId } });

    const remaining = await prisma.domain.findMany({ where: { projectId } });
    expect(remaining).toHaveLength(0);
  });

  // ── Test 4: smtp_credentials_encrypted column no longer exists ────────────

  it('settings table does not have smtp_credentials_encrypted column', async () => {
    const result = await pgClient.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'settings' AND column_name = 'smtp_credentials_encrypted'`,
    );
    expect(result.rows).toHaveLength(0);
  });

  // ── Test 5: from_address column no longer exists ──────────────────────────

  it('settings table does not have from_address column', async () => {
    const result = await pgClient.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'settings' AND column_name = 'from_address'`,
    );
    expect(result.rows).toHaveLength(0);
  });
});
