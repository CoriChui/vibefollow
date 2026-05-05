import { Injectable } from '@nestjs/common';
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
   * SQL uses `embedding <=> $1::vector` which triggers the
   * `knowledge_chunks_embedding_hnsw_idx` HNSW index.
   */
  async queryTopK(
    projectId: string,
    embedding: number[],
    k: number = this.defaultTopK,
  ): Promise<RagQueryResultDto[]> {
    const embeddingLiteral = `[${embedding.join(',')}]`;

    // Explicit `::uuid` cast on `project_id`: Prisma binds string parameters
    // as `text`, and Postgres won't implicitly cast text to uuid (error 42883:
    // "operator does not exist: uuid = text"). Without the cast, every RAG
    // query fails the moment a draft survives the trigger evaluator and
    // reaches the orchestrator.
    const rows = await this.prisma.$queryRawUnsafe<RagRow[]>(
      `SELECT id, source_id, content, 1 - (embedding <=> $1::vector) AS score
       FROM knowledge_chunks
       WHERE project_id = $2::uuid
       ORDER BY embedding <=> $1::vector
       LIMIT $3`,
      embeddingLiteral,
      projectId,
      k,
    );

    return rows.map((row) => ({
      chunkId: row.id,
      sourceId: row.source_id,
      content: row.content,
      score: Number(row.score),
    }));
  }
}
