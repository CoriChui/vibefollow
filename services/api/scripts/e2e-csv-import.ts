/**
 * E2E test for the CSV import feature.
 *
 * Hits the running dev API (localhost:54676) end-to-end:
 *
 *   1. Pick / verify a project + founder, mint a JWT
 *   2. Upload an in-memory 5-row CSV via multipart
 *   3. Wait for `mapping_pending` (AI column mapper runs)
 *   4. Confirm with a deterministic manual mapping (so the test
 *      doesn't depend on what Haiku happened to propose)
 *   5. Poll until completed
 *   6. Assert DB state:
 *        - 5 tracked_users rows with the right external_user_ids
 *        - 5 user_signed_up events with the right occurredAt timestamps
 *        - suppressTriggersUntil populated (fire_welcome_emails=false)
 *   7. Send a REAL (non-import) event for one of the users
 *   8. Assert the watermark on that user is cleared
 *   9. Clean up (delete the test users + their events + the import job)
 *
 * Run:
 *   pnpm --filter @ai-revenue-manager/api exec tsx scripts/e2e-csv-import.ts
 *
 * Requires the dev stack to be running (`just dev`).
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

import { PrismaClient } from '@prisma/client';
import { JwtService } from '@nestjs/jwt';
import * as dotenv from 'dotenv';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const API_BASE = process.env.API_BASE ?? 'http://localhost:54676/api';
const PROJECT_NAME_HINT = 'E2E Test Alpha';
const TEST_USER_PREFIX = 'csv-e2e-';

function loadEnv(): void {
  const here = join(process.cwd(), '.env');
  if (existsSync(here)) dotenv.config({ path: here });
}

function check(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`  ✗ ${message}`);
    process.exit(1);
  }
  console.log(`  ✓ ${message}`);
}

function step(label: string): void {
  console.log(`\n── ${label} ──`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function makeCsv(): { bytes: Buffer; rows: number } {
  // 5 rows with mixed shape — exercise: email mapping, external_user_id
  // fallback, signup_at parsing in various formats, traits overflow.
  const headers = ['Email Address', 'Account ID', 'Created', 'Plan', 'Country'];
  const rows: string[][] = [
    [`${TEST_USER_PREFIX}1@example.com`, 'acct-csv-e2e-1', '2024-01-15T10:00:00Z', 'pro', 'US'],
    [`${TEST_USER_PREFIX}2@example.com`, 'acct-csv-e2e-2', '2024-03-20', 'free', 'UK'],
    [`${TEST_USER_PREFIX}3@example.com`, 'acct-csv-e2e-3', '2024-06-01 09:00:00', 'pro', 'DE'],
    [`${TEST_USER_PREFIX}4@example.com`, 'acct-csv-e2e-4', '01/15/2025', 'enterprise', 'FR'],
    [`${TEST_USER_PREFIX}5@example.com`, 'acct-csv-e2e-5', 'not-a-date', 'free', 'JP'],
  ];
  const lines = [headers.join(','), ...rows.map((r) => r.join(','))];
  return { bytes: Buffer.from(lines.join('\n') + '\n', 'utf-8'), rows: rows.length };
}

async function uploadCsv(token: string, projectId: string, csv: Buffer): Promise<any> {
  // Node 20+ has native FormData/Blob. No external multipart lib needed.
  const form = new FormData();
  form.append('file', new Blob([csv], { type: 'text/csv' }), 'csv-e2e.csv');
  const res = await fetch(`${API_BASE}/projects/${projectId}/imports/csv`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`upload failed ${res.status}: ${JSON.stringify(body)}`);
  return body.data;
}

async function getJob(token: string, projectId: string, jobId: string): Promise<any> {
  const res = await fetch(`${API_BASE}/projects/${projectId}/imports/${jobId}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`getJob failed ${res.status}: ${JSON.stringify(body)}`);
  return body.data;
}

async function confirmJob(
  token: string,
  projectId: string,
  jobId: string,
  payload: any,
): Promise<any> {
  const res = await fetch(`${API_BASE}/projects/${projectId}/imports/${jobId}/confirm`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`confirm failed ${res.status}: ${JSON.stringify(body)}`);
  return body.data;
}

async function waitForStatus(
  token: string,
  projectId: string,
  jobId: string,
  target: string[],
  timeoutMs = 60_000,
): Promise<any> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const j = await getJob(token, projectId, jobId);
    if (target.includes(j.status)) return j;
    if (j.status === 'failed') {
      throw new Error(`job failed: ${j.errorMessage ?? 'no error message'}`);
    }
    await sleep(1000);
  }
  throw new Error(`timeout waiting for status in [${target.join(',')}]`);
}

async function postSdkEvent(
  apiKey: string,
  externalUserId: string,
  name: string,
  occurredAt: string,
): Promise<void> {
  const res = await fetch(`${API_BASE}/v1/events`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      external_user_id: externalUserId,
      name,
      timestamp: occurredAt,
    }),
  });
  if (!res.ok) {
    const body = await res.json();
    throw new Error(`event post failed ${res.status}: ${JSON.stringify(body)}`);
  }
}

async function main(): Promise<void> {
  loadEnv();
  if (!process.env.JWT_SECRET) {
    console.error('JWT_SECRET not set; run from services/api so .env is picked up.');
    process.exit(2);
  }

  const prisma = new PrismaClient();
  let cleanupNeeded = false;
  let importJobId: string | null = null;
  let projectId = '';

  try {
    step('Resolve project + founder');
    const project = await prisma.project.findFirst({
      where: { name: PROJECT_NAME_HINT },
      include: { founder: true, apiKeys: { where: { status: 'active' }, take: 1 } },
    });
    if (!project) throw new Error(`No project named "${PROJECT_NAME_HINT}"`);
    if (project.apiKeys.length === 0) {
      throw new Error(
        `Project "${PROJECT_NAME_HINT}" has no active API key — needed for the event-watermark step`,
      );
    }
    projectId = project.id;
    console.log(`  project: ${project.name} [${project.id}]`);
    console.log(`  founder: ${project.founder.email}`);

    step('Mint founder JWT');
    const jwt = new JwtService({ secret: process.env.JWT_SECRET });
    const token = jwt.sign({ sub: project.founder.id }, { expiresIn: '1h' });
    console.log(`  jwt ✓ (${token.slice(0, 12)}…)`);

    // We can't read the api key plaintext from the DB (only its hash is
    // stored), so for the watermark dissolution step we'll generate a
    // fresh ephemeral key via the api-keys endpoint.
    step('Mint ephemeral ingest API key');
    const keyRes = await fetch(`${API_BASE}/projects/${projectId}/api-keys`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: `csv-e2e-${Date.now()}` }),
    });
    if (!keyRes.ok) {
      throw new Error(`api-key create failed ${keyRes.status}: ${await keyRes.text()}`);
    }
    const keyBody = await keyRes.json();
    const apiKey: string = keyBody.data.plaintext;
    const apiKeyId: string = keyBody.data.id;
    console.log(`  api key: ${apiKey.slice(0, 6)}…${apiKey.slice(-4)}`);

    step('Pre-flight: confirm no stale test rows in DB');
    const stalePre = await prisma.trackedUser.count({
      where: { projectId, externalUserId: { startsWith: 'acct-csv-e2e-' } },
    });
    if (stalePre > 0) {
      console.log(`  deleting ${stalePre} stale rows from prior run`);
      await prisma.trackedUser.deleteMany({
        where: { projectId, externalUserId: { startsWith: 'acct-csv-e2e-' } },
      });
    }
    console.log('  clean ✓');

    step('Upload CSV');
    const { bytes, rows: csvRowCount } = makeCsv();
    const uploaded = await uploadCsv(token, projectId, bytes);
    importJobId = uploaded.id;
    cleanupNeeded = true;
    console.log(`  job: ${uploaded.id}`);
    console.log(`  detected headers: ${uploaded.detectedHeaders.join(', ')}`);
    check(uploaded.status === 'mapping_pending', 'status is mapping_pending');
    check(uploaded.detectedHeaders.length === 5, 'detected all 5 headers');
    if (uploaded.aiMapping) {
      console.log(`  ai mapping suggested email→${uploaded.aiMapping.email ?? '(null)'}`);
    } else {
      console.log('  ai mapping unavailable (acceptable — we use a manual mapping)');
    }

    step('Confirm with deterministic manual mapping');
    const manualMapping = {
      email: 'Email Address',
      external_user_id: 'Account ID',
      signup_at: 'Created',
      timezone: null,
      first_name: null,
      last_name: null,
      traits: ['Plan', 'Country'],
    };
    const confirmed = await confirmJob(token, projectId, uploaded.id, {
      columnMapping: manualMapping,
      fireWelcomeEmails: false,
    });
    check(confirmed.status === 'queued', 'status is queued after confirm');
    check(confirmed.fireWelcomeEmails === false, 'fire_welcome_emails persisted as false');

    step('Wait for import to complete');
    const completed = await waitForStatus(token, projectId, uploaded.id, ['completed'], 30_000);
    check(completed.status === 'completed', 'reached completed status');
    check(completed.rowsTotal === csvRowCount, `rows_total is ${csvRowCount}`);
    check(
      completed.rowsCreated + completed.rowsUpdated === csvRowCount,
      `all ${csvRowCount} rows landed (created+updated)`,
    );
    check(completed.rowsErrored === 0, 'zero errored rows on the clean fixture');
    console.log(`  created=${completed.rowsCreated} updated=${completed.rowsUpdated}`);

    step('Verify users in DB');
    const imported = await prisma.trackedUser.findMany({
      where: { projectId, externalUserId: { startsWith: 'acct-csv-e2e-' } },
      orderBy: { externalUserId: 'asc' },
      include: { events: { where: { name: 'user_signed_up' } } },
    });
    check(imported.length === csvRowCount, `${csvRowCount} tracked_users rows present`);
    for (const u of imported) {
      check(u.email !== null, `${u.externalUserId} has email`);
      check(
        u.suppressTriggersUntil !== null,
        `${u.externalUserId} has suppressTriggersUntil set (welcome suppressed)`,
      );
      check(u.events.length === 1, `${u.externalUserId} has exactly 1 user_signed_up event`);
      const traits = (u.traits ?? {}) as Record<string, unknown>;
      check(
        typeof traits.Plan === 'string' && typeof traits.Country === 'string',
        `${u.externalUserId} has Plan + Country folded into traits`,
      );
    }

    step('Verify signup_at parsing across formats');
    const byId = new Map(imported.map((u) => [u.externalUserId, u]));
    const u1 = byId.get('acct-csv-e2e-1');
    check(
      u1!.events[0].occurredAt.toISOString() === '2024-01-15T10:00:00.000Z',
      'ISO with Z parsed correctly',
    );
    const u2 = byId.get('acct-csv-e2e-2');
    check(
      u2!.events[0].occurredAt.toISOString() === '2024-03-20T00:00:00.000Z',
      'date-only ISO parsed as UTC midnight',
    );
    const u3 = byId.get('acct-csv-e2e-3');
    check(
      u3!.events[0].occurredAt.toISOString() === '2024-06-01T09:00:00.000Z',
      'yyyy-MM-dd HH:mm:ss parsed correctly',
    );
    const u4 = byId.get('acct-csv-e2e-4');
    check(
      u4!.events[0].occurredAt.toISOString() === '2025-01-15T00:00:00.000Z',
      'MM/dd/yyyy parsed correctly',
    );
    const u5 = byId.get('acct-csv-e2e-5');
    check(
      u5!.events[0].occurredAt.getTime() > Date.now() - 5 * 60 * 1000,
      'unparseable date falls back to now (within last 5 min)',
    );

    step('Watermark dissolution — send a REAL event for one imported user');
    const targetUser = imported[0];
    await postSdkEvent(apiKey, targetUser.externalUserId, 'app_opened', new Date().toISOString());
    // The ingest worker is async; poll briefly for the watermark to clear.
    let watermarkAfter: Date | null = targetUser.suppressTriggersUntil;
    for (let i = 0; i < 30 && watermarkAfter !== null; i++) {
      await sleep(500);
      const refreshed = await prisma.trackedUser.findUnique({ where: { id: targetUser.id } });
      watermarkAfter = refreshed?.suppressTriggersUntil ?? null;
    }
    check(watermarkAfter === null, 'real event cleared the watermark on the target user');

    step('Watermark unchanged on the OTHER imported users');
    const others = await prisma.trackedUser.findMany({
      where: {
        projectId,
        externalUserId: { startsWith: 'acct-csv-e2e-', not: targetUser.externalUserId },
      },
    });
    const stillSuppressed = others.filter((u) => u.suppressTriggersUntil !== null).length;
    check(
      stillSuppressed === csvRowCount - 1,
      `${csvRowCount - 1}/${csvRowCount - 1} non-target users still suppressed`,
    );

    step('Cleanup');
    await prisma.trackedUser.deleteMany({
      where: { projectId, externalUserId: { startsWith: 'acct-csv-e2e-' } },
    });
    if (importJobId) {
      await prisma.importJob.delete({ where: { id: importJobId } }).catch(() => undefined);
    }
    await prisma.apiKey.delete({ where: { id: apiKeyId } }).catch(() => undefined);
    console.log('  test rows + job + key removed');

    console.log('\n✅ All e2e checks passed.');
  } catch (err) {
    console.error('\n❌ E2E FAILED:');
    console.error(err);
    if (cleanupNeeded && projectId) {
      console.log('\nAttempting cleanup…');
      await prisma.trackedUser
        .deleteMany({
          where: { projectId, externalUserId: { startsWith: 'acct-csv-e2e-' } },
        })
        .catch(() => undefined);
      if (importJobId) {
        await prisma.importJob.delete({ where: { id: importJobId } }).catch(() => undefined);
      }
    }
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

main();
