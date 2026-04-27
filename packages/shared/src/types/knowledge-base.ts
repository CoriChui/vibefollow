import { z } from 'zod';

// ── Status & type enums ────────────────────────────────────────────────────────

export const KnowledgeSourceStatus = z.enum(['auto_imported', 'client_added', 'stale']);
export type KnowledgeSourceStatus = z.infer<typeof KnowledgeSourceStatus>;

export const KnowledgeSourceType = z.enum(['url', 'file', 'text']);
export type KnowledgeSourceType = z.infer<typeof KnowledgeSourceType>;

// ── DTOs ──────────────────────────────────────────────────────────────────────

export const KnowledgeChunkDto = z.object({
  id: z.string().uuid(),
  sourceId: z.string().uuid(),
  content: z.string().min(1),
  tokenCount: z.number().int().min(0),
});

export type KnowledgeChunkDto = z.infer<typeof KnowledgeChunkDto>;

export const KnowledgeSourceDto = z.object({
  id: z.string().uuid(),
  type: KnowledgeSourceType,
  status: KnowledgeSourceStatus,
  url: z.string().url().optional(),
  title: z.string().optional(),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
});

export type KnowledgeSourceDto = z.infer<typeof KnowledgeSourceDto>;

export const RagQueryResultDto = z.object({
  chunkId: z.string().uuid(),
  sourceId: z.string().uuid(),
  content: z.string().min(1),
  score: z.number(),
});

export type RagQueryResultDto = z.infer<typeof RagQueryResultDto>;
