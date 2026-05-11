#!/usr/bin/env node
/**
 * CLI script: reembed-kb
 *
 * Re-embeds every `knowledge_chunks` row whose `embedding_model` does not match
 * the current `EMBEDDING_MODEL` env value, in batches of 96.
 *
 * Idempotent: each row's `embedding_model` is updated atomically with its new
 * embedding, so a crash mid-run resumes cleanly on retry. Already-current rows
 * are skipped.
 *
 * Usage (from repo root):
 *   pnpm --filter ./services/api reembed-kb              # re-embed all stale chunks
 *   pnpm --filter ./services/api reembed-kb -- --dry-run # show what would change
 *
 * Runs against compiled `dist/`. See backfill-brand-profiles.cjs header for
 * rationale (NestJS DI + emitDecoratorMetadata + tsx limitation).
 */

const { NestFactory } = require('@nestjs/core');
const { ConfigService } = require('@nestjs/config');
const { AppModule } = require('../dist/app.module');
const { PrismaService } = require('../dist/database/prisma.service');
const { OpenAiEmbeddingsClient } = require('../dist/modules/knowledge-base/embeddings/openai-embeddings.client');

const BATCH_SIZE = 96;

async function main() {
  const dryRun = process.argv.includes('--dry-run');

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['log', 'error', 'warn'],
  });

  const config = app.get(ConfigService);
  const prisma = app.get(PrismaService);
  const embeddings = app.get(OpenAiEmbeddingsClient);

  const targetModel = config.get('EMBEDDING_MODEL');
  if (!targetModel) {
    console.error('EMBEDDING_MODEL env var is not set');
    process.exit(1);
  }

  console.log(`[reembed-kb] Target model: ${targetModel}`);
  console.log(`[reembed-kb] Dry run: ${dryRun}`);

  const stale = await prisma.$queryRawUnsafe(
    `SELECT id, project_id, content
       FROM knowledge_chunks
      WHERE embedding_model <> $1
      ORDER BY project_id, position`,
    targetModel,
  );

  console.log(`[reembed-kb] Stale chunks: ${stale.length}`);

  if (stale.length === 0) {
    console.log('[reembed-kb] Nothing to do.');
    await app.close();
    process.exit(0);
  }

  // Group by project for nicer logging only — embeddings batch is global.
  const perProject = stale.reduce((acc, row) => {
    acc[row.project_id] = (acc[row.project_id] ?? 0) + 1;
    return acc;
  }, {});
  for (const [projectId, count] of Object.entries(perProject)) {
    console.log(`[reembed-kb]   project ${projectId}: ${count} chunks`);
  }

  if (dryRun) {
    console.log('[reembed-kb] --dry-run, exiting.');
    await app.close();
    process.exit(0);
  }

  let done = 0;
  for (let i = 0; i < stale.length; i += BATCH_SIZE) {
    const batch = stale.slice(i, i + BATCH_SIZE);
    const texts = batch.map((row) => row.content);

    const vectors = await embeddings.embedMany(texts);

    for (let j = 0; j < batch.length; j++) {
      const row = batch[j];
      const embeddingLiteral = `[${vectors[j].join(',')}]`;
      await prisma.$executeRawUnsafe(
        `UPDATE knowledge_chunks
            SET embedding = $1::vector,
                embedding_model = $2
          WHERE id = $3::uuid`,
        embeddingLiteral,
        targetModel,
        row.id,
      );
    }
    done += batch.length;
    console.log(`[reembed-kb] Updated ${done} / ${stale.length}`);
  }

  console.log(`[reembed-kb] Done. Re-embedded ${done} chunks → ${targetModel}.`);
  await app.close();
  process.exit(0);
}

main().catch((err) => {
  console.error('[reembed-kb] FAILED:', err);
  process.exit(1);
});
