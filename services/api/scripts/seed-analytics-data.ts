/**
 * Dev-only: seed enough send/reply/event volume for StartClaw that the
 * dashboard + analytics + queue-benchmarks all light up with real numbers
 * instead of "—" + "Calibrating".
 *
 * Inserts:
 *   - 60 fresh Draft rows (status=auto_sent) tied to existing tracked-users
 *   - 60 EmailSendLog rows distributed across delivered/opened/clicked/
 *     bounced/complained/sent, with sent_at spread over the last 30 days
 *     so MTD + 7d/30d/90d windows all populate
 *   - 6 Event rows of name='production_plan_subscribed' so the conversion
 *     denominator + numerator both produce a real rate
 *
 * Thresholds the data crosses:
 *   - MIN_SAMPLES_FOR_RATES = 20  → bounce/complaint/open/click rates show
 *   - SENDER_QUALITY_MIN_SAMPLES = 50 → "Calibrating" flips to real reading
 *
 * Idempotent on re-run via a unique trigger-rule + tracked-user pair: we
 * stamp drafts with a synthetic confidence_score=0.99 so a follow-up run
 * can be detected and skipped if desired (not enforced — re-running just
 * piles on more rows, which is fine in dev).
 *
 * Usage:
 *   pnpm --filter @ai-revenue-manager/api exec tsx scripts/seed-analytics-data.ts
 */

import { PrismaClient, type EmailSendLogStatus } from '@prisma/client';

const STARTCLAW_PROJECT_ID = '0f81b757-c121-452c-a4a6-3d2662675f49';
const CONVERSION_EVENT = 'production_plan_subscribed';

// Total = 52 (matches available tracked-users in StartClaw). Crosses both
// thresholds: MIN_SAMPLES_FOR_RATES=20 and SENDER_QUALITY_MIN_SAMPLES=50.
const STATUS_DISTRIBUTION: Array<{ status: EmailSendLogStatus; count: number }> = [
  { status: 'opened', count: 30 },
  { status: 'clicked', count: 10 },
  { status: 'delivered', count: 7 },
  { status: 'sent', count: 3 },
  { status: 'bounced', count: 1 },
  { status: 'complained', count: 1 },
];

const prisma = new PrismaClient();

function randomBetween(min: number, max: number): number {
  return min + Math.floor(Math.random() * (max - min + 1));
}

async function main(): Promise<void> {
  const totalSends = STATUS_DISTRIBUTION.reduce((a, b) => a + b.count, 0);
  console.log(`Seeding ${totalSends} send-logs into StartClaw…`);

  // Pull tracked-users that don't already have N=totalSends recent drafts so
  // each gets a unique (project, tracked_user, trigger_rule) tuple — avoids
  // bumping into any per-user dedupe later.
  const trackedUsers = await prisma.trackedUser.findMany({
    where: { projectId: STARTCLAW_PROJECT_ID },
    select: { id: true, email: true, timezone: true },
    take: totalSends,
    orderBy: { createdAt: 'asc' },
  });

  if (trackedUsers.length < totalSends) {
    throw new Error(
      `Need ${totalSends} tracked-users, only found ${trackedUsers.length}. Re-seed users first.`,
    );
  }

  const now = new Date();
  // Keep every send inside the current calendar month so MTD lights up too
  // (the monthly-usage rollup is month-bounded; the 30d benchmarks window
  // happily includes anything older). Spans from the 1st of this month up
  // to now, with each row jittered within that window.
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const earliest = Math.max(now.getTime() - 12 * 24 * 60 * 60 * 1000, monthStart);

  // 1) Drafts. Required: project_id, tracked_user_id, trigger_rule, status,
  // generation_strategy. Token + cost columns drive the AI Cost section,
  // so populate with plausible per-Sonnet-call numbers.
  const draftRows: Array<{
    id: string;
    trackedUserId: string;
    sentAt: Date;
    targetStatus: EmailSendLogStatus;
    toEmail: string;
  }> = [];

  let cursor = 0;
  for (const bucket of STATUS_DISTRIBUTION) {
    for (let i = 0; i < bucket.count; i++) {
      const user = trackedUsers[cursor++]!;
      const sentAt = new Date(earliest + Math.floor(Math.random() * (now.getTime() - earliest)));
      const id = crypto.randomUUID();
      draftRows.push({
        id,
        trackedUserId: user.id,
        sentAt,
        targetStatus: bucket.status,
        toEmail: user.email ?? `noemail-${user.id.slice(0, 8)}@example.com`,
      });
    }
  }

  await prisma.$transaction(
    draftRows.map((r, idx) =>
      prisma.draft.create({
        data: {
          id: r.id,
          projectId: STARTCLAW_PROJECT_ID,
          trackedUserId: r.trackedUserId,
          triggerRule: 'welcome',
          status: 'auto_sent',
          subject: `Welcome to StartClaw [analytics seed]`,
          bodyHtml: '<p>Seed.</p>',
          bodyText: 'Seed.',
          sentAt: r.sentAt,
          createdAt: r.sentAt,
          updatedAt: r.sentAt,
          generationStrategy: 'cohort_with_opener',
          llmInputTokens: randomBetween(80, 140),
          llmCachedInputTokens: randomBetween(40, 80),
          llmCacheCreationTokens: 0,
          llmOutputTokens: randomBetween(60, 120),
          llmCostMicroUsd: randomBetween(2000, 4500), // ≈ $0.002–$0.0045 per draft
          llmModel: idx % 3 === 0 ? 'claude-haiku-4-5-20251001' : 'claude-sonnet-4-5-20250929',
        },
      }),
    ),
  );
  console.log(`  ✓ ${draftRows.length} drafts inserted`);

  // 2) Email send-logs — one per draft, status from the bucket above.
  await prisma.$transaction(
    draftRows.map((r) =>
      prisma.emailSendLog.create({
        data: {
          projectId: STARTCLAW_PROJECT_ID,
          draftId: r.id,
          trackedUserId: r.trackedUserId,
          toEmail: r.toEmail,
          status: r.targetStatus,
          prompt: {},
          retrievedChunks: [],
          llmReasoning: 'seed',
          confidenceScore: 0.99,
          providerMessageId: `seed-${r.id.slice(0, 12)}`,
          sentAt: r.sentAt,
        },
      }),
    ),
  );
  console.log(`  ✓ ${draftRows.length} email_send_logs inserted`);

  // 3) Conversion events — 6 of the opened/clicked recipients should "convert"
  // (fire the production_plan_subscribed key-action) within 7 days of their
  // send. Drives the Conversion column away from "0 converted".
  const convertibleSends = draftRows.filter(
    (r) => r.targetStatus === 'opened' || r.targetStatus === 'clicked',
  );
  const conversionTargets = convertibleSends.slice(0, 6);
  await prisma.$transaction(
    conversionTargets.map((r) =>
      prisma.event.create({
        data: {
          projectId: STARTCLAW_PROJECT_ID,
          trackedUserId: r.trackedUserId,
          name: CONVERSION_EVENT,
          properties: { plan: 'production', source: 'analytics-seed' },
          occurredAt: new Date(r.sentAt.getTime() + 2 * 24 * 60 * 60 * 1000), // 2d after send
        },
      }),
    ),
  );
  console.log(`  ✓ ${conversionTargets.length} conversion events inserted`);

  await prisma.$disconnect();
  console.log('\nDone. Refresh /projects/dashboard, /projects/queue, /projects/analytics.');
}

main().catch((err) => {
  console.error('seed-analytics-data failed:', err);
  process.exitCode = 1;
  void prisma.$disconnect();
});
