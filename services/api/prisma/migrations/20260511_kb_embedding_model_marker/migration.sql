-- Add audit marker for the embedding model that produced each KB chunk's vector.
-- Models with different training are not vector-comparable; this column lets the
-- re-embedding script find rows that still use the old model and bring them up
-- to date without re-embedding chunks that are already on the new model.
--
-- Default is the legacy model name so freshly-migrated existing rows are tagged
-- correctly without a backfill on the migration itself.

ALTER TABLE knowledge_chunks
  ADD COLUMN IF NOT EXISTS embedding_model text NOT NULL DEFAULT 'text-embedding-ada-002';

-- Pinned HNSW index re-creation guard, per knowledge-base/CLAUDE.md "HNSW index pinning policy".
-- This migration does not touch the index, but follow the policy in case a later
-- migration drops it accidentally.
CREATE INDEX IF NOT EXISTS knowledge_chunks_embedding_hnsw_idx
  ON knowledge_chunks
  USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);
