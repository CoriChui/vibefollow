import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  GoneException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../database/prisma.service.js';
import { OpenAiEmbeddingsClient } from './embeddings/openai-embeddings.client.js';
import { chunkText, countTokens } from './chunking/chunker.js';
import { extractFromUrl } from './extractors/url.extractor.js';
import { extractFromFile, type FileInput } from './extractors/file.extractor.js';
import { MarkitdownClient } from './extractors/markitdown.client.js';
import { MarkitdownClientService } from './markitdown-client.service.js';
import type { Env } from '@ai-revenue-manager/shared';

// ── Document-upload types ─────────────────────────────────────────────────────

/** Allowed MIME types for file upload (server-side validation). */
export const UPLOAD_ALLOWED_MIMES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
  'text/markdown',
  // Some browsers / OSes send the legacy text/x-markdown variant for .md files.
  // Both refer to the same RFC-7763 format; treat them as equivalent.
  'text/x-markdown',
]);

/** Allowed file extensions (fallback for generic application/octet-stream). */
const UPLOAD_ALLOWED_EXTENSIONS = /\.(pdf|docx|txt|md)$/i;

/** In-memory extraction cache TTL: 10 minutes. */
const EXTRACTION_TTL_MS = 10 * 60 * 1000;

export interface ExtractedSection {
  id: string;
  heading: string;
  preview: string;
  fullText: string;
  tokenCount: number;
}

export interface ExtractionPayload {
  extractionId: string;
  filename: string;
  sections: ExtractedSection[];
  totalTokens: number;
}

interface CacheEntry {
  payload: ExtractionPayload;
  timer: ReturnType<typeof setTimeout>;
}

/** Rough char-to-token estimate used for fixed-size fallback chunking. */
function estimateTokens(text: string): number {
  const words = text.split(/\s+/).filter(Boolean).length;
  return Math.ceil(words / 0.75);
}

/**
 * Parse Markdown into sections.
 * Splits on `## ` headings.  Falls back to fixed ~800-token chunks when there
 * are no headings.
 */
export function parseMarkdownIntoSections(markdown: string): Omit<ExtractedSection, 'id'>[] {
  // Try to split on ## headings (h2)
  const headingPattern = /^## (.+)$/m;

  if (headingPattern.test(markdown)) {
    // Split preserving the delimiter
    const parts = markdown.split(/(?=^## )/m).filter((p) => p.trim());

    const sections: Omit<ExtractedSection, 'id'>[] = [];

    for (const part of parts) {
      const lines = part.split('\n');
      const firstLine = lines[0] ?? '';
      const headingMatch = /^## (.+)$/.exec(firstLine);
      const heading = headingMatch ? headingMatch[1].trim() : firstLine.trim() || 'Section';
      const body = lines.slice(1).join('\n').trim();
      const fullText = body || part.trim();
      const preview = fullText.slice(0, 200);
      const tokenCount = estimateTokens(fullText);
      sections.push({ heading, preview, fullText, tokenCount });
    }

    return sections.length > 0 ? sections : [fallbackSection(markdown)];
  }

  // No headings — fixed-size chunks (~800 tokens ≈ ~3200 chars)
  const CHUNK_CHARS = 3200;
  const sections: Omit<ExtractedSection, 'id'>[] = [];
  let remaining = markdown.trim();
  let idx = 0;

  while (remaining.length > 0) {
    const chunk = remaining.slice(0, CHUNK_CHARS).trim();
    remaining = remaining.slice(CHUNK_CHARS).trim();
    sections.push({
      heading: `Section ${idx + 1}`,
      preview: chunk.slice(0, 200),
      fullText: chunk,
      tokenCount: estimateTokens(chunk),
    });
    idx++;
  }

  return sections.length > 0 ? sections : [fallbackSection(markdown)];
}

function fallbackSection(text: string): Omit<ExtractedSection, 'id'> {
  return {
    heading: 'Content',
    preview: text.slice(0, 200),
    fullText: text.trim(),
    tokenCount: estimateTokens(text),
  };
}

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

  /** In-memory store for pending extractions (TTL-evicted). */
  private readonly extractionCache = new Map<string, CacheEntry>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly embeddings: OpenAiEmbeddingsClient,
    private readonly config: ConfigService<Env, true>,
    private readonly markitdown: MarkitdownClient,
    private readonly markitdownClientService: MarkitdownClientService,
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
    const overlapTokens = this.config.get('KB_CHUNK_OVERLAP_TOKENS', { infer: true });
    const embeddingModel = this.config.get('EMBEDDING_MODEL', { infer: true });

    const chunks = chunkText(text, { min: minTokens, max: maxTokens, overlap: overlapTokens });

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
      const tokenCount = countTokens(content);
      const embeddingLiteral = `[${vector.join(',')}]`;

      await this.prisma.$executeRawUnsafe(
        `INSERT INTO knowledge_chunks (id, project_id, source_id, content, embedding, embedding_model, token_count, position, created_at)
         VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3, $4::vector, $5, $6, $7, now())`,
        source.projectId,
        sourceId,
        content,
        embeddingLiteral,
        embeddingModel,
        tokenCount,
        i,
      );
    }

    this.logger.log({ sourceId, chunkCount: chunks.length }, 'Ingest complete');
  }

  // ── Document upload: extract + commit ─────────────────────────────────────

  /**
   * Validate MIME type for document upload.
   * Falls back to extension check when MIME is generic (application/octet-stream).
   */
  private validateUploadMime(mimeType: string, filename: string): void {
    const normalised = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';

    if (normalised === 'application/octet-stream') {
      if (!UPLOAD_ALLOWED_EXTENSIONS.test(filename)) {
        throw new BadRequestException({
          errors: [
            {
              code: 'unsupported_format',
              message: `File extension not allowed. Accepted: .pdf, .docx, .txt, .md`,
            },
          ],
        });
      }
      return;
    }

    if (!UPLOAD_ALLOWED_MIMES.has(normalised)) {
      throw new BadRequestException({
        errors: [
          {
            code: 'unsupported_format',
            message: `File type '${normalised}' is not supported. Accepted: PDF, DOCX, TXT, MD`,
          },
        ],
      });
    }
  }

  /**
   * Returns true for MIME types (or extensions when MIME is octet-stream) that
   * can be read directly as UTF-8 text without going through the markitdown sidecar.
   * The sidecar only supports PDF / DOCX / HTML — TXT and MD would return 400.
   */
  private isPlainTextFile(mimeType: string, filename: string): boolean {
    const normalised = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
    if (
      normalised === 'text/plain' ||
      normalised === 'text/markdown' ||
      normalised === 'text/x-markdown'
    ) {
      return true;
    }
    if (normalised === 'application/octet-stream') {
      return /\.(txt|md)$/i.test(filename);
    }
    return false;
  }

  /**
   * Extract sections from an uploaded document without writing to the database.
   * Returns an ExtractionPayload held in memory for 10 minutes.
   *
   * TXT / MD files are read directly as UTF-8 — the markitdown sidecar does not
   * support those MIME types and would return 400.
   */
  async extractDocumentSections(file: {
    buffer: Buffer;
    mimeType: string;
    filename: string;
  }): Promise<ExtractionPayload> {
    this.validateUploadMime(file.mimeType, file.filename);

    // Reject empty uploads at the extract step. A 0-byte file (or a file
    // markitdown can't parse) used to pass through here, then 500 deep in
    // the OpenAI embeddings client at commit time with an opaque error.
    // Fail loud and early — the founder gets an actionable 400 instead.
    if (file.buffer.length === 0) {
      throw new BadRequestException({
        errors: [
          {
            code: 'file_empty',
            message: 'The uploaded file is empty — nothing to extract.',
            field: 'file',
          },
        ],
      });
    }

    let markdown: string;
    if (this.isPlainTextFile(file.mimeType, file.filename)) {
      // Read directly as UTF-8 — no markitdown round-trip needed.
      markdown = file.buffer.toString('utf-8');
    } else {
      markdown = await this.markitdownClientService.convertToMarkdown({
        buffer: file.buffer,
        mimeType: file.mimeType,
        filename: file.filename,
      });
    }

    if (!markdown.trim()) {
      throw new BadRequestException({
        errors: [
          {
            code: 'file_empty',
            message:
              'No readable text found in the uploaded file — it may be image-only or corrupted.',
            field: 'file',
          },
        ],
      });
    }

    const rawSections = parseMarkdownIntoSections(markdown);
    const sections: ExtractedSection[] = rawSections.map((s, i) => ({
      ...s,
      id: `sec-${i}`,
    }));

    const totalTokens = sections.reduce((sum, s) => sum + s.tokenCount, 0);

    const extractionId = randomUUID();

    const payload: ExtractionPayload = {
      extractionId,
      filename: file.filename,
      sections,
      totalTokens,
    };

    // Store with TTL eviction
    const timer = setTimeout(() => {
      this.extractionCache.delete(extractionId);
    }, EXTRACTION_TTL_MS);

    // Allow Node to exit without waiting for this timer
    if (timer.unref) timer.unref();

    this.extractionCache.set(extractionId, { payload, timer });

    return payload;
  }

  /**
   * Commit selected sections from a pending extraction to the knowledge base.
   * Generates embeddings and inserts knowledge_chunks with FILE provenance fields.
   */
  async commitDocumentSections(
    projectId: string,
    extractionId: string,
    selectedSectionIds: string[],
  ): Promise<{ sourcesCreated: number; chunksCreated: number; filename: string }> {
    const entry = this.extractionCache.get(extractionId);

    if (!entry) {
      throw new GoneException({
        errors: [
          {
            code: 'extraction_expired',
            message: 'Extraction expired or not found. Please re-upload the file.',
          },
        ],
      });
    }

    const { payload } = entry;

    const selectedSections = payload.sections.filter((s) => selectedSectionIds.includes(s.id));

    if (selectedSections.length === 0) {
      throw new BadRequestException({
        errors: [
          {
            code: 'no_sections_selected',
            message: 'No valid sections matched the provided selectedSectionIds.',
          },
        ],
      });
    }

    // Create a KnowledgeSource row for provenance
    const source = await this.prisma.knowledgeSource.create({
      data: {
        projectId,
        type: 'file',
        status: 'client_added',
        filename: payload.filename,
      },
    });

    // Embed all selected section texts
    const texts = selectedSections.map((s) => s.fullText);
    const embeddingVectors = await this.embeddings.embedMany(texts);

    // Read the embedding model name once so every chunk in this batch is
    // tagged identically. Mirror of the URL/text ingest path above.
    const embeddingModel = this.config.get('EMBEDDING_MODEL', { infer: true });

    // Insert chunks with FILE provenance fields.
    // Critical: `embedding_model` MUST be set explicitly. Letting the column
    // default ('text-embedding-ada-002') win would falsely tag chunks made
    // with the new model and poison the HNSW index for RAG retrieval (see
    // knowledge-base/CLAUDE.md "Embedding model marker" section).
    for (let i = 0; i < selectedSections.length; i++) {
      const section = selectedSections[i];
      const vector = embeddingVectors[i];
      const embeddingLiteral = `[${vector.join(',')}]`;

      await this.prisma.$executeRawUnsafe(
        `INSERT INTO knowledge_chunks
           (id, project_id, source_id, content, embedding, embedding_model, token_count,
            position, source_kind, source_filename, source_section_heading,
            ingested_at, created_at)
         VALUES
           (gen_random_uuid(), $1::uuid, $2::uuid, $3, $4::vector, $5, $6, $7, 'FILE', $8, $9, now(), now())`,
        projectId,
        source.id,
        section.fullText,
        embeddingLiteral,
        embeddingModel,
        section.tokenCount,
        i,
        payload.filename,
        section.heading,
      );
    }

    // Evict from cache now that commit is done
    clearTimeout(entry.timer);
    this.extractionCache.delete(extractionId);

    this.logger.log(
      { projectId, sourceId: source.id, chunksCreated: selectedSections.length },
      'Document commit complete',
    );

    return {
      sourcesCreated: 1,
      chunksCreated: selectedSections.length,
      filename: payload.filename,
    };
  }
}
