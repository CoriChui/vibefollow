import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../../database/prisma.service.js';
import type { Env, RagQueryResultDto } from '@ai-revenue-manager/shared';

interface RagRow {
  id: string;
  source_id: string;
  content: string;
  score: number;
}

@Injectable()
export class KnowledgeRagService {
  private readonly logger = new Logger(KnowledgeRagService.name);
  private readonly defaultTopK: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {
    this.defaultTopK = this.config.get('KB_RAG_TOP_K', { infer: true });
  }

  /**
   * Queries the knowledge_chunks table using cosine distance via the HNSW index.
   * Returns the top-k most similar chunks for the given project.
   *
   * Wrapped in a transaction so `SET LOCAL hnsw.ef_search` only applies to
   * this query (Postgres scopes `SET LOCAL` to the transaction). ef_search=100
   * trades a little throughput for higher recall — at our scale (per-tenant
   * KBs of <10k chunks) recall is the binding constraint, not throughput.
   *
   * The `::uuid` cast on `project_id` is required because Prisma binds string
   * parameters as `text`, and Postgres won't implicitly cast text to uuid.
   */
  async queryTopK(
    projectId: string,
    embedding: number[],
    k: number = this.defaultTopK,
  ): Promise<RagQueryResultDto[]> {
    const embeddingLiteral = `[${embedding.join(',')}]`;
    const t0 = Date.now();

    const rows = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL hnsw.ef_search = 100');
      return tx.$queryRawUnsafe<RagRow[]>(
        `SELECT id, source_id, content, 1 - (embedding <=> $1::vector) AS score
         FROM knowledge_chunks
         WHERE project_id = $2::uuid
         ORDER BY embedding <=> $1::vector
         LIMIT $3`,
        embeddingLiteral,
        projectId,
        k,
      );
    });

    const results = rows.map((row) => ({
      chunkId: row.id,
      sourceId: row.source_id,
      content: row.content,
      score: Number(row.score),
    }));

    this.logger.debug(
      {
        projectId,
        k,
        hits: results.length,
        topScore: results[0]?.score,
        ms: Date.now() - t0,
      },
      'rag.queryTopK',
    );

    return results;
  }
}
