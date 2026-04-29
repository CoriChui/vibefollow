import { Injectable, Logger, NotFoundException, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service.js';
import { OpenAiEmbeddingsClient } from './embeddings/openai-embeddings.client.js';
import { chunkText } from './chunking/chunker.js';
import { extractFromUrl } from './extractors/url.extractor.js';
import { extractFromFile, type FileInput } from './extractors/file.extractor.js';
import { MarkitdownClient } from './extractors/markitdown.client.js';
import type { Env } from '@ai-revenue-manager/shared';

export interface KnowledgeSourceWithChunkCount {
  id: string;
  projectId: string;
  type: string;
  status: string;
  title: string | null;
  url: string | null;
  filename: string | null;
  mimeType: string | null;
  createdAt: Date;
  updatedAt: Date;
  chunkCount: number;
}

@Injectable()
export class KnowledgeBaseService {
  private readonly logger = new Logger(KnowledgeBaseService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly embeddings: OpenAiEmbeddingsClient,
    private readonly config: ConfigService<Env, true>,
    private readonly markitdown: MarkitdownClient,
  ) {}

  /** Add a URL source: creates the KnowledgeSource row with client_added status. Ingest runs async. */
  async addUrl(projectId: string, url: string): Promise<{ id: string }> {
    const source = await this.prisma.knowledgeSource.create({
      data: {
        projectId,
        type: 'url',
        status: 'client_added',
        url,
      },
    });

    // Fire-and-forget ingest (errors logged, not thrown to caller)
    this.runIngest(source.id, async () => {
      const timeoutMs = this.config.get('KB_FETCH_TIMEOUT_MS', { infer: true });
      const maxBytes = this.config.get('KB_FETCH_MAX_BYTES', { infer: true });
      return extractFromUrl(url, { timeoutMs, maxBytes }, this.markitdown);
    }).catch((err: unknown) => {
      this.logger.error({ sourceId: source.id, error: String(err) }, 'URL ingest failed');
    });

    return { id: source.id };
  }

  /** Add a plain-text source. */
  async addText(projectId: string, title: string, content: string): Promise<{ id: string }> {
    const source = await this.prisma.knowledgeSource.create({
      data: {
        projectId,
        type: 'text',
        status: 'client_added',
        title,
      },
    });

    this.runIngest(source.id, () => Promise.resolve(content)).catch((err: unknown) => {
      this.logger.error({ sourceId: source.id, error: String(err) }, 'Text ingest failed');
    });

    return { id: source.id };
  }

  /** Add a file source. */
  async addFile(projectId: string, file: FileInput): Promise<{ id: string }> {
    const source = await this.prisma.knowledgeSource.create({
      data: {
        projectId,
        type: 'file',
        status: 'client_added',
        filename: file.filename ?? null,
        mimeType: file.mimeType,
      },
    });

    this.runIngest(source.id, async () => extractFromFile(file, this.markitdown)).catch(
      (err: unknown) => {
        this.logger.error({ sourceId: source.id, error: String(err) }, 'File ingest failed');
      },
    );

    return { id: source.id };
  }

  /** Lists knowledge sources for a project with chunk counts. */
  async listSources(
    projectId: string,
    opts: { offset: number; limit: number },
  ): Promise<{ rows: KnowledgeSourceWithChunkCount[]; total: number }> {
    const [sources, total] = await Promise.all([
      this.prisma.knowledgeSource.findMany({
        where: { projectId },
        skip: opts.offset,
        take: opts.limit,
        orderBy: { createdAt: 'desc' },
        include: { _count: { select: { chunks: true } } },
      }),
      this.prisma.knowledgeSource.count({ where: { projectId } }),
    ]);

    const rows: KnowledgeSourceWithChunkCount[] = sources.map((s) => ({
      id: s.id,
      projectId: s.projectId,
      type: s.type,
      status: s.status,
      title: s.title,
      url: s.url,
      filename: s.filename,
      mimeType: s.mimeType,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      chunkCount: s._count.chunks,
    }));

    return { rows, total };
  }

  /** Deletes a knowledge source and cascade-deletes its chunks. */
  async deleteSource(projectId: string, sourceId: string): Promise<void> {
    const source = await this.prisma.knowledgeSource.findFirst({
      where: { id: sourceId, projectId },
    });

    if (!source) {
      throw new NotFoundException({
        code: 'knowledge_source_not_found',
        message: 'Knowledge source not found',
      });
    }

    await this.prisma.knowledgeSource.delete({ where: { id: sourceId } });
  }

  /** Re-indexes a knowledge source: deletes existing chunks and re-runs ingest. */
  async reindexSource(projectId: string, sourceId: string): Promise<void> {
    const source = await this.prisma.knowledgeSource.findFirst({
      where: { id: sourceId, projectId },
    });

    if (!source) {
      throw new NotFoundException({
        code: 'knowledge_source_not_found',
        message: 'Knowledge source not found',
      });
    }

    if (!source.url && source.type === 'url') {
      throw new BadRequestException({
        code: 'source_url_missing',
        message: 'Cannot reindex URL source: original URL is missing',
      });
    }

    // Delete existing chunks
    await this.prisma.knowledgeChunk.deleteMany({ where: { sourceId } });

    // Re-run ingest based on source type
    this.runIngest(source.id, async () => {
      if (source.type === 'url' && source.url) {
        const timeoutMs = this.config.get('KB_FETCH_TIMEOUT_MS', { infer: true });
        const maxBytes = this.config.get('KB_FETCH_MAX_BYTES', { infer: true });
        return extractFromUrl(source.url, { timeoutMs, maxBytes }, this.markitdown);
      }
      throw new BadRequestException({
        code: 'reindex_not_supported',
        message: 'Only URL sources can be reindexed (file and text require re-upload)',
      });
    }).catch((err: unknown) => {
      this.logger.error({ sourceId: source.id, error: String(err) }, 'Reindex failed');
    });
  }

  /**
   * Core ingest pipeline:
   * 1. Extracts text via the provided extractor function.
   * 2. Chunks the text.
   * 3. Embeds each chunk.
   * 4. Persists chunks with embeddings.
   */
  async runIngest(sourceId: string, extractor: () => Promise<string>): Promise<void> {
    const source = await this.prisma.knowledgeSource.findUnique({
      where: { id: sourceId },
      select: { projectId: true },
    });

    if (!source) {
      throw new NotFoundException({
        code: 'knowledge_source_not_found',
        message: 'Knowledge source not found during ingest',
      });
    }

    const text = await extractor();

    const minTokens = this.config.get('KB_CHUNK_MIN_TOKENS', { infer: true });
    const maxTokens = this.config.get('KB_CHUNK_MAX_TOKENS', { infer: true });

    const chunks = chunkText(text, { min: minTokens, max: maxTokens });

    if (chunks.length === 0) {
      this.logger.warn({ sourceId }, 'No chunks produced from ingest');
      return;
    }

    this.logger.log({ sourceId, chunkCount: chunks.length }, 'Embedding chunks');

    const embeddingVectors = await this.embeddings.embedMany(chunks);

    // Persist chunks with embeddings using raw SQL (vector type requires literal cast)
    for (let i = 0; i < chunks.length; i++) {
      const content = chunks[i];
      const vector = embeddingVectors[i];
      const tokenCount = Math.ceil(content.split(/\s+/).filter(Boolean).length / 0.75);
      const embeddingLiteral = `[${vector.join(',')}]`;

      await this.prisma.$executeRawUnsafe(
        `INSERT INTO knowledge_chunks (id, project_id, source_id, content, embedding, token_count, position, created_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4::vector, $5, $6, now())`,
        source.projectId,
        sourceId,
        content,
        embeddingLiteral,
        tokenCount,
        i,
      );
    }

    this.logger.log({ sourceId, chunkCount: chunks.length }, 'Ingest complete');
  }
}
