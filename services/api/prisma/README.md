# Prisma

## Pinned migrations

Some migrations in this directory are hand-pinned and must not be deleted by `prisma migrate dev` resets:

- `0002_hnsw_index_template` — placeholder for the HNSW vector index. The real index ships in feature 05 (knowledge-base / `knowledge_chunks` table).

When running `prisma migrate dev` to generate a new migration, always use `--create-only` so you can review the SQL before applying it. Never use bare `prisma migrate dev` against a shared or production database.

## Vector columns

For `vector` columns, use the `Unsupported` type in the Prisma schema:

```prisma
embedding Unsupported("vector(1536)")
```

Prisma does not natively model pgvector columns; `Unsupported` keeps the schema honest while raw SQL handles index creation.

## HNSW index convention

When adding an HNSW index (feature 05+), create a hand-pinned migration with:

```sql
CREATE INDEX CONCURRENTLY idx_knowledge_chunks_embedding
  ON knowledge_chunks USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);
```

See feature 05 spec for the full knowledge-base schema.
