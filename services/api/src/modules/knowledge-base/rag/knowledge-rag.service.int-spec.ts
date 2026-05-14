/**
 * KnowledgeRagService integration test.
 * Requires a local PostgreSQL DB with pgvector extension and
 * the knowledge_base schema applied (DATABASE_URL pointing to localhost).
 *
 * Skipped automatically when DATABASE_URL is absent or points to a remote host.
 */
import { execSync } from 'child_process';
import { PrismaClient } from '@prisma/client';

const dbUrl = process.env['DATABASE_URL'];
const isLocalDb =
  typeof dbUrl === 'string' && (dbUrl.includes('localhost') || dbUrl.includes('127.0.0.1'));

const describeOrSkip = dbUrl && isLocalDb ? describe : describe.skip;

describeOrSkip('KnowledgeRagService integration (requires local DATABASE_URL)', () => {
  let prisma: PrismaClient;
  let founderId: string;
  let projectId: string;
  let sourceId: string;

  beforeAll(async () => {
    execSync('pnpm --filter @ai-revenue-manager/api db:migrate:deploy', {
      stdio: 'inherit',
      cwd: process.cwd(),
    });

    prisma = new PrismaClient();
    await prisma.$connect();

    // Seed a founder
    await prisma.$executeRawUnsafe(
      `INSERT INTO users (id, email, status, created_at, updated_at)
         VALUES (gen_random_uuid(), 'rag-test@example.com', 'active', now(), now())
         RETURNING id`,
    );
    const founders = await prisma.$queryRawUnsafe<Array<{ id: string }>>(
      `SELECT id FROM users WHERE email = 'rag-test@example.com' LIMIT 1`,
    );
    founderId = founders[0].id;

    // Seed a project. Cast $N::uuid because $executeRawUnsafe passes
    // string parameters as TEXT and Postgres won't implicitly coerce.
    await prisma.$executeRawUnsafe(
      `INSERT INTO projects (id, founder_id, name, timezone, status, created_at, updated_at)
         VALUES (gen_random_uuid(), $1::uuid, 'RAG Test Project', 'UTC', 'active', now(), now())`,
      founderId,
    );
    const projects = await prisma.$queryRawUnsafe<Array<{ id: string }>>(
      `SELECT id FROM projects WHERE founder_id = $1::uuid LIMIT 1`,
      founderId,
    );
    projectId = projects[0].id;

    // Seed a knowledge source
    await prisma.$executeRawUnsafe(
      `INSERT INTO knowledge_sources (id, project_id, type, status, created_at, updated_at)
         VALUES (gen_random_uuid(), $1::uuid, 'text', 'client_added', now(), now())`,
      projectId,
    );
    const sources = await prisma.$queryRawUnsafe<Array<{ id: string }>>(
      `SELECT id FROM knowledge_sources WHERE project_id = $1::uuid LIMIT 1`,
      projectId,
    );
    sourceId = sources[0].id;

    // Seed 10 chunks with distinct known vectors.
    // Vector at index i has a 1.0 at dimension i, rest 0s (one-hot).
    // The target query will be the vector for index 0: [1, 0, 0, ...].
    // Expected order: chunk 0 closest (score ~1.0), then decreasing similarity.
    for (let i = 0; i < 10; i++) {
      const vec = Array(1536).fill(0) as number[];
      vec[i] = 1.0;
      const vecLiteral = `[${vec.join(',')}]`;

      await prisma.$executeRawUnsafe(
        `INSERT INTO knowledge_chunks (id, project_id, source_id, content, embedding, token_count, position, created_at)
           VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3, $4::vector, $5, $6, now())`,
        projectId,
        sourceId,
        `Chunk number ${i}`,
        vecLiteral,
        50,
        i,
      );
    }
  });

  afterAll(async () => {
    if (prisma) {
      // Clean up test data
      await prisma.$executeRawUnsafe(
        `DELETE FROM knowledge_sources WHERE project_id = $1::uuid`,
        projectId,
      );
      await prisma.$executeRawUnsafe(`DELETE FROM projects WHERE id = $1::uuid`, projectId);
      await prisma.$executeRawUnsafe(`DELETE FROM users WHERE id = $1::uuid`, founderId);
      await prisma.$disconnect();
    }
  });

  it('returns top-5 results ordered by cosine similarity', async () => {
    // Query vector: one-hot for dimension 0
    const queryVec = Array(1536).fill(0) as number[];
    queryVec[0] = 1.0;
    const vecLiteral = `[${queryVec.join(',')}]`;

    const rows = await prisma.$queryRawUnsafe<Array<{ content: string; score: number }>>(
      `SELECT content, 1 - (embedding <=> $1::vector) AS score
         FROM knowledge_chunks WHERE project_id = $2::uuid
         ORDER BY embedding <=> $1::vector LIMIT 5`,
      vecLiteral,
      projectId,
    );

    expect(rows).toHaveLength(5);

    // The most similar chunk should be "Chunk number 0" with score ≈ 1.0
    expect(rows[0].content).toBe('Chunk number 0');
    expect(Number(rows[0].score)).toBeCloseTo(1.0, 2);

    // Scores should be non-increasing
    for (let i = 1; i < rows.length; i++) {
      expect(Number(rows[i].score)).toBeLessThanOrEqual(Number(rows[i - 1].score));
    }
  });

  it('HNSW index exists on knowledge_chunks.embedding', async () => {
    // We can't reliably assert the planner USES the HNSW index in this
    // test — with only 10 seeded rows the optimizer correctly prefers a
    // sequential scan. The HNSW-pinning policy (see knowledge-base/CLAUDE.md)
    // is about the index surviving migrations, not about per-query planner
    // choice. Verifying its existence in pg_indexes is the durable check.
    const rows = await prisma.$queryRawUnsafe<Array<{ indexname: string }>>(
      `SELECT indexname FROM pg_indexes WHERE tablename = 'knowledge_chunks'`,
    );
    const indexNames = rows.map((r) => r.indexname);
    expect(indexNames).toContain('knowledge_chunks_embedding_hnsw_idx');
  });
});
