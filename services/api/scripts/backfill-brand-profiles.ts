#!/usr/bin/env node
/**
 * CLI script: backfill-brand-profiles
 *
 * Enqueues Brand-Capture BullMQ jobs for all active projects that have no
 * existing BrandProfile row.
 *
 * Usage (from repo root):
 *   pnpm --filter ./services/api backfill:brand-profiles
 *
 * Or directly:
 *   cd services/api && tsx scripts/backfill-brand-profiles.ts
 */

import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module.js';
import { BrandProfileService } from '../src/modules/brand-profile/brand-profile.service.js';

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['log', 'error', 'warn'],
  });

  const svc = app.get(BrandProfileService);
  const result = await svc.backfillAll();

  console.log('Backfill complete:', result);

  await app.close();
  process.exit(0);
}

main().catch((err: unknown) => {
  console.error('Backfill failed:', err);
  process.exit(1);
});
