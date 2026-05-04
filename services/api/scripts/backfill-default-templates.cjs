#!/usr/bin/env node
/**
 * CLI script: backfill-default-templates
 *
 * For every active project that has no Template rows, creates a placeholder
 * BrandProfile (vibe=plain) if needed and seeds one default plain Template.
 * Idempotent — re-runs are safe.
 *
 * Runs against compiled `dist/`. See backfill-brand-profiles.cjs header for
 * rationale (NestJS DI + emitDecoratorMetadata + tsx limitation).
 *
 * Usage (from repo root):
 *   pnpm --filter ./services/api backfill:default-templates             # creates rows
 *   pnpm --filter ./services/api backfill:default-templates -- --dry-run # preview only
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
  const result = await svc.backfillAllDefaults({ dryRun });

  console.log(dryRun ? 'Backfill (dry-run) result:' : 'Backfill result:', result);

  await app.close();
  process.exit(0);
}

main().catch((err) => {
  console.error('Backfill failed:', err);
  process.exit(1);
});
