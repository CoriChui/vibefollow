/**
 * Dev-only: seed a fresh "welcome" cluster on StartClaw and fire the
 * trigger-rules cron so the queue UI gets a new pending cluster card.
 *
 * Usage (from repo root):
 *   pnpm --filter @ai-revenue-manager/api exec tsx scripts/seed-pending-cluster.ts
 *
 * Idempotent: re-running creates a new run with new external_user_ids
 * (timestamp-suffixed) so welcome rule keeps matching.
 */

import { PrismaClient } from '@prisma/client';
import { Queue } from 'bullmq';

const STARTCLAW_PROJECT_ID = '0f81b757-c121-452c-a4a6-3d2662675f49';
const TRIGGER_RULES_QUEUE = 'trigger-rules';
const TRIGGER_RULES_JOB = 'trigger-rules-hourly';

const prisma = new PrismaClient();

async function main(): Promise<void> {
  const suffix = Date.now().toString(36);
  const recipients = [
    { name: 'kaonstudio', email: 'kaonstudio@gmail.com', timezone: 'Asia/Almaty' },
    { name: 'tessa', email: `tessa+${suffix}@example.com`, timezone: 'America/New_York' },
    { name: 'jasper', email: `jasper+${suffix}@example.com`, timezone: 'Europe/Berlin' },
    { name: 'mara', email: `mara+${suffix}@example.com`, timezone: 'Asia/Tokyo' },
  ];

  console.log(`Inserting ${recipients.length} tracked users into StartClaw…`);
  // doNotSendGate blocks users whose lastEventAt is within the last
  // AI_ENGINE_MIN_RECENT_INACTIVE_HOURS (default 4h) — "user_recently_active".
  // Welcome rule still requires the signup event to be within 24h. Plant the
  // signup 5h ago: outside the inactivity window, inside the welcome window.
  const now = new Date();
  const eventTime = new Date(now.getTime() - 5 * 60 * 60 * 1000);
  const userIds: string[] = [];
  for (const r of recipients) {
    const externalId = `seed-${r.name}-${suffix}`;
    const user = await prisma.trackedUser.upsert({
      where: {
        projectId_externalUserId: {
          projectId: STARTCLAW_PROJECT_ID,
          externalUserId: externalId,
        },
      },
      create: {
        projectId: STARTCLAW_PROJECT_ID,
        externalUserId: externalId,
        email: r.email,
        timezone: r.timezone,
        traits: { first_name: r.name.charAt(0).toUpperCase() + r.name.slice(1) },
        lifecycleStage: 'signed_up',
        createdAt: eventTime,
        updatedAt: eventTime,
        lastEventAt: eventTime,
      },
      update: {
        email: r.email,
        timezone: r.timezone,
        lifecycleStage: 'signed_up',
        lastEventAt: eventTime,
      },
    });
    userIds.push(user.id);
    // Welcome rule matcher requires an event named `signup` (not `signed_up`)
    // — see services/api/src/modules/ai-engine/trigger-engine/rules/welcome.rule.ts.
    await prisma.event.upsert({
      where: {
        projectId_trackedUserId_name_occurredAt: {
          projectId: STARTCLAW_PROJECT_ID,
          trackedUserId: user.id,
          name: 'signup',
          occurredAt: eventTime,
        },
      },
      create: {
        projectId: STARTCLAW_PROJECT_ID,
        trackedUserId: user.id,
        name: 'signup',
        properties: { source: 'seed-script' },
        occurredAt: now,
      },
      update: {},
    });
    console.log(`  ✓ ${r.name} <${r.email}> ${r.timezone} (${user.id})`);
  }

  console.log(`Enqueueing ${TRIGGER_RULES_JOB} job on queue "${TRIGGER_RULES_QUEUE}"…`);
  const queue = new Queue(TRIGGER_RULES_QUEUE, {
    connection: {
      host: process.env.REDIS_HOST ?? 'localhost',
      port: Number(process.env.REDIS_PORT ?? 51663),
    },
  });
  const job = await queue.add(TRIGGER_RULES_JOB, {}, { removeOnComplete: 50, removeOnFail: 100 });
  console.log(`  ✓ enqueued job ${job.id}`);
  await queue.close();

  console.log(
    '\nDone. The trigger-rules processor should pick this up within 1–2s. Refresh /queue to see the new cluster.',
  );
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error('seed-pending-cluster failed:', err);
  process.exitCode = 1;
  void prisma.$disconnect();
});
