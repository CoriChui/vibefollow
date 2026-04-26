-- HNSW index template: this migration is hand-pinned and MUST NOT be deleted by `prisma migrate dev` resets.
-- The first real index lands when knowledge_chunks ships in feature 05.
DO $$ BEGIN
  /* HNSW template — feature 05 will replace with CREATE INDEX ... USING hnsw (embedding vector_cosine_ops) WITH (m=16, ef_construction=64); */
  NULL;
END $$;
