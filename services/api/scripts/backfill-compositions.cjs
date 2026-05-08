#!/usr/bin/env node
/**
 * CLI script: backfill-compositions
 *
 * Walks every Template row; for any row whose slotDefaults JSON does not
 * yet carry a `composition` field, synthesises one via legacyToComposition
 * and writes it into both Template.slotDefaults AND the head
 * TemplateVersion.snapshot. Idempotent — re-runs skip already-migrated rows.
 *
 * Runs against compiled `dist/` (same rationale as backfill-default-templates.cjs).
 *
 * Usage (from repo root):
 *   pnpm --filter ./services/api backfill:compositions             # writes
 *   pnpm --filter ./services/api backfill:compositions -- --dry-run # preview only
 */

const { NestFactory } = require('@nestjs/core');
const { AppModule } = require('../dist/app.module');
const { TemplateBackfillService } = require('../dist/modules/templates/backfill');

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['log', 'error', 'warn'],
  });

  const svc = app.get(TemplateBackfillService);
  const result = await svc.backfillCompositions({ dryRun });

  console.log(
    dryRun ? 'Composition backfill (dry-run) result:' : 'Composition backfill result:',
    result,
  );

  await app.close();
  process.exit(0);
}

main().catch((err) => {
  console.error('Composition backfill failed:', err);
  process.exit(1);
});
