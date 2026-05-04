#!/usr/bin/env node
/**
 * CLI script: backfill-default-templates
 *
 * Seeds a plain default Template for every active project that has no Template row.
 *
 * Usage (from repo root):
 *   pnpm --filter ./services/api backfill:default-templates
 *
 * Or directly:
 *   cd services/api && tsx scripts/backfill-default-templates.ts
 *
 * Flags:
 *   --dry-run   Print what would happen without writing to the DB.
 *
 * Rollout sequence:
 *   1. Run this script (dry-run first, then live).
 *   2. Verify all projects have a default Template.
 *   3. Set EMAIL_RENDERER_USE_TEMPLATES=true in the API env and restart.
 */

import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module.js';
import { TemplateBackfillService } from '../src/modules/templates/backfill.js';

async function main() {
  const dryRun = process.argv.includes('--dry-run');

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['log', 'error', 'warn'],
  });

  const svc = app.get(TemplateBackfillService);
  const result = await svc.backfillAllDefaults({ dryRun });

  console.log('Backfill result:', result);

  await app.close();
  process.exit(0);
}

main().catch((err: unknown) => {
  console.error('Backfill failed:', err);
  process.exit(1);
});
