/**
 * Dev-only: fire "Send now" on a cluster from the CLI. Mirrors
 * CohortActionsService.sendCohortNow exactly — flips mutable children to
 * approved + deadline_at=now() + forceSend=true, then enqueues an
 * off-schedule drafts-deadline tick. Useful for exercising the full
 * Send-now → bypass quiet-hours → Postmark dispatch chain without
 * clicking through the UI.
 *
 * Usage:
 *   pnpm --filter @ai-revenue-manager/api exec tsx scripts/send-cluster-now.ts <cohort-draft-id>
 */

import { PrismaClient } from '@prisma/client';
import { Queue } from 'bullmq';

const DRAFTS_DEADLINE_QUEUE = 'drafts-deadline';
const DRAFTS_DEADLINE_JOB = 'drafts-deadline-tick';

const MUTABLE_STATUSES = ['pending', 'approved', 'edited', 'postponed'] as const;

async function main(): Promise<void> {
  const cohortDraftId = process.argv[2];
  if (!cohortDraftId) {
    console.error('Usage: send-cluster-now.ts <cohort-draft-id>');
    process.exit(1);
  }

  const prisma = new PrismaClient();
  const now = new Date();
  const affected = await prisma.draft.updateMany({
    where: { cohortDraftId, status: { in: [...MUTABLE_STATUSES] } },
    data: { status: 'approved', deadlineAt: now, forceSend: true },
  });
  console.log(`Flipped ${affected.count} draft(s) → approved + force_send=true`);

  const queue = new Queue(DRAFTS_DEADLINE_QUEUE, {
    connection: {
      host: process.env.REDIS_HOST ?? 'localhost',
      port: Number(process.env.REDIS_PORT ?? 51663),
    },
  });
  const job = await queue.add(DRAFTS_DEADLINE_JOB, {}, { removeOnComplete: 50, removeOnFail: 100 });
  console.log(`Enqueued ${DRAFTS_DEADLINE_JOB} job ${job.id}`);
  await queue.close();
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error('send-cluster-now failed:', err);
  process.exitCode = 1;
});
