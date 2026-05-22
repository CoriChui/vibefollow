/**
 * Dev-only: force a fresh AI-narrated insights pass without waiting
 * for the hourly cron. Enqueues an off-schedule
 * `insights-narration-tick` job; the running API's processor picks
 * it up and refreshes every "live" project. After the job settles
 * the script queries `generated_insights` and prints what Haiku
 * produced for the most-recently-updated project so we can eyeball
 * quality.
 *
 * Usage:
 *   pnpm --filter @ai-revenue-manager/api exec tsx scripts/refresh-insights.ts [projectId]
 *
 * The optional projectId argument filters the post-run printout to
 * a single project's rows. Without it the script prints all rows
 * generated this run.
 */

import { Queue } from 'bullmq';
import { PrismaClient } from '@prisma/client';

const QUEUE = 'insights-narration';
const JOB = 'insights-narration-tick';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main(): Promise<void> {
  const projectIdArg = process.argv[2];
  const startedAt = new Date();

  const queue = new Queue(QUEUE, {
    connection: {
      host: process.env.REDIS_HOST ?? 'localhost',
      port: Number(process.env.REDIS_PORT ?? 51663),
    },
  });
  // The scheduler already registered a repeatable job with the
  // stable jobId 'insights-narration-tick'. To fire an immediate
  // off-schedule run we add a one-shot with a different jobId so
  // it doesn't collide with the repeatable.
  const job = await queue.add(
    JOB,
    {},
    { jobId: `${JOB}-manual-${Date.now()}`, removeOnComplete: 50, removeOnFail: 100 },
  );
  console.log(`Enqueued ${JOB} job ${job.id} at ${startedAt.toISOString()}.`);
  await queue.close();

  console.log('Waiting up to 90s for processor to land insights…');
  const prisma = new PrismaClient();
  try {
    const deadlineMs = Date.now() + 90_000;
    let rowsThisRun: Awaited<ReturnType<typeof prisma.generatedInsight.findMany>> = [];
    while (Date.now() < deadlineMs) {
      rowsThisRun = await prisma.generatedInsight.findMany({
        where: {
          generatedAt: { gt: startedAt },
          ...(projectIdArg ? { projectId: projectIdArg } : {}),
        },
        orderBy: { generatedAt: 'desc' },
      });
      if (rowsThisRun.length > 0) break;
      await sleep(2_000);
      process.stdout.write('.');
    }
    process.stdout.write('\n');

    if (rowsThisRun.length === 0) {
      console.log(
        '\n(No new rows landed in 90s. Either the processor is wedged or every project had nothing to narrate.)',
      );
      return;
    }

    console.log(`\n── Generated ${rowsThisRun.length} insights ──────────────────────`);
    const byProject = new Map<string, typeof rowsThisRun>();
    for (const row of rowsThisRun) {
      const arr = byProject.get(row.projectId) ?? [];
      arr.push(row);
      byProject.set(row.projectId, arr);
    }
    for (const [projectId, rows] of byProject) {
      const project = await prisma.project.findUnique({
        where: { id: projectId },
        select: { name: true },
      });
      console.log(`\nProject: ${project?.name ?? '?'} [${projectId}]`);
      for (const row of rows) {
        console.log(`  [${row.severity}] ${row.kind}`);
        console.log(`    ${row.title}`);
        console.log(`    ${row.body}`);
        if (row.actionJson) {
          console.log(`    action: ${JSON.stringify(row.actionJson)}`);
        }
      }
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
