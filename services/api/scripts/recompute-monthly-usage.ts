/**
 * Dev-only: fire the monthly-usage recompute job for all projects so the
 * dashboard's §00 metric strip (Sends/Replies/Drafts Queued MTD) refreshes
 * after seeding new data. The scheduled cron runs once nightly — too slow
 * for dev. This enqueues an off-schedule job that the processor picks up
 * immediately.
 *
 * Usage:
 *   pnpm --filter @ai-revenue-manager/api exec tsx scripts/recompute-monthly-usage.ts
 */

import { Queue } from 'bullmq';

const QUEUE = 'monthly-usage';
const JOB = 'monthly-usage-nightly';

async function main(): Promise<void> {
  const queue = new Queue(QUEUE, {
    connection: {
      host: process.env.REDIS_HOST ?? 'localhost',
      port: Number(process.env.REDIS_PORT ?? 51663),
    },
  });
  const job = await queue.add(JOB, {}, { removeOnComplete: 50, removeOnFail: 100 });
  console.log(`Enqueued ${JOB} job ${job.id}`);
  await queue.close();
}

main().catch((err) => {
  console.error('recompute-monthly-usage failed:', err);
  process.exitCode = 1;
});
