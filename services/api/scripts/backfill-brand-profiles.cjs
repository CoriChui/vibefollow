#!/usr/bin/env node
/**
 * CLI script: backfill-brand-profiles
 *
 * Enqueues Brand-Capture BullMQ jobs for all active projects that have no
 * existing BrandProfile row.
 *
 * Runs against the compiled `dist/` output. Why CommonJS + dist/ instead of
 * `tsx scripts/*.ts`: NestJS DI relies on `emitDecoratorMetadata`, which tsx
 * (esbuild-based) does NOT honor. The compiled TypeScript via `nest build`
 * preserves the metadata and resolves DI graphs correctly. Run `pnpm build`
 * first; the npm script does so automatically.
 *
 * Usage (from repo root):
 *   pnpm --filter ./services/api backfill:brand-profiles
 *
 * Or directly:
 *   cd services/api && pnpm build && node scripts/backfill-brand-profiles.cjs
 */

const { NestFactory } = require('@nestjs/core');
const { AppModule } = require('../dist/app.module');
const { BrandProfileService } = require('../dist/modules/brand-profile/brand-profile.service');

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

main().catch((err) => {
  console.error('Backfill failed:', err);
  process.exit(1);
});
