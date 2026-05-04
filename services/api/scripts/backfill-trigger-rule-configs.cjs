#!/usr/bin/env node
/**
 * CLI script: backfill-trigger-rule-configs
 *
 * Seeds one TriggerRuleConfig row per standard kind (8 kinds) for every existing
 * Project. Idempotent — re-running yields 0 new rows for projects already seeded.
 * Existing predicateJson edits are PRESERVED (rows with an existing (projectId, kind)
 * pair are skipped, not overwritten).
 *
 * Logs { projectId, kind, action: 'created' | 'skipped' } per row.
 *
 * Runs against the compiled `dist/` output. Why CommonJS + dist/ instead of
 * `tsx scripts/*.ts`: NestJS DI relies on `emitDecoratorMetadata`, which tsx
 * (esbuild-based) does NOT honor. The compiled TypeScript via `nest build`
 * preserves the metadata and resolves DI graphs correctly. Run `pnpm build`
 * first; the npm script does so automatically.
 *
 * Usage (from repo root):
 *   pnpm --filter ./services/api backfill:trigger-rules
 *
 * Or directly:
 *   cd services/api && pnpm build && node scripts/backfill-trigger-rule-configs.cjs
 *
 * Post-deploy note:
 *   This script MUST be run after deploying feature 09 Stage A to seed existing
 *   projects. New projects created after deployment are seeded automatically via
 *   ProjectsService.create. No migration data mutation is included — run this
 *   script once post-deploy.
 */

const { NestFactory } = require('@nestjs/core');
const { AppModule } = require('../dist/app.module');
const { PrismaService } = require('../dist/database/prisma.service');
const { seedDefaultRuleConfigsForProject } = require('../dist/modules/projects/projects.service');

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['log', 'error', 'warn'],
  });

  const prisma = app.get(PrismaService);

  // Fetch all projects regardless of status (active, paused, etc.).
  const projects = await prisma.project.findMany({
    select: { id: true },
  });

  console.log(`Found ${projects.length} projects to process.`);

  let totalCreated = 0;
  let totalSkipped = 0;

  for (const { id: projectId } of projects) {
    const results = await seedDefaultRuleConfigsForProject(projectId, prisma);

    for (const { kind, action } of results) {
      console.log(JSON.stringify({ projectId, kind, action }));
      if (action === 'created') totalCreated++;
      else totalSkipped++;
    }
  }

  console.log(`\nBackfill complete: ${totalCreated} created, ${totalSkipped} skipped.`);

  await app.close();
  process.exit(0);
}

main().catch((err) => {
  console.error('Backfill failed:', err);
  process.exit(1);
});
