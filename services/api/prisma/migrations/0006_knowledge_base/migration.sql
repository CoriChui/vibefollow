CREATE TYPE knowledge_source_type AS ENUM ('url', 'file', 'text');

CREATE TYPE knowledge_source_status AS ENUM ('auto_imported', 'client_added', 'stale');

CREATE TABLE knowledge_sources (
  id          UUID                    PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  UUID                    NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  type        knowledge_source_type   NOT NULL,
  status      knowledge_source_status NOT NULL DEFAULT 'client_added',
  title       TEXT,
  url         TEXT,
  file_name   TEXT,
  mime_type   TEXT,
  created_at  TIMESTAMPTZ             NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ             NOT NULL DEFAULT now()
);

CREATE INDEX knowledge_sources_project_id_idx ON knowledge_sources(project_id);

CREATE TABLE knowledge_chunks (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  UUID        NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  source_id   UUID        NOT NULL REFERENCES knowledge_sources(id) ON DELETE CASCADE,
  content     TEXT        NOT NULL,
  embedding   vector(1536),
  token_count INTEGER     NOT NULL DEFAULT 0,
  position    INTEGER     NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX knowledge_chunks_project_id_idx ON knowledge_chunks(project_id);
CREATE INDEX knowledge_chunks_source_id_idx ON knowledge_chunks(source_id);

-- HNSW index for cosine similarity search via pgvector.
-- Pinned parameters: m=16, ef_construction=64, vector_cosine_ops.
-- This fulfils the placeholder set in 0002_hnsw_index_template.
CREATE INDEX knowledge_chunks_embedding_hnsw_idx
  ON knowledge_chunks
  USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

-- ProductFacts: stores Claude-extracted (and founder-corrected) product information.
-- One row per project (UNIQUE on project_id). Used by the onboarding auto-import flow.
CREATE TABLE product_facts (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id     UUID        NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
  facts          JSONB       NOT NULL,
  last_edited_at TIMESTAMPTZ NOT NULL
);
