# Plan — feature 05-knowledge-base

Feature: Knowledge Base (URL/file/text ingest, chunking, ada-002 embeddings, pgvector RAG)
Release: 2026-04-24-foundations
Created: 2026-04-27 (model: opus)
Tasks: 5 · test_coverage_pct: 1.0

## Summary

Five sequential tasks delivering KB ingest (URL/file/text), 500–1000-token chunking,
ada-002 embeddings persisted into pgvector with a hand-pinned HNSW index, top-5 cosine
RAG service, the onboarding homepage + `/pricing` auto-import via Claude strict-schema
extraction, and the wiring exports needed by feature 06 (AI engine).

## Execution order

1. `kb-prisma-schema-and-hnsw-migration` — Prisma `KnowledgeSource` + `KnowledgeChunk`
   models (vector(1536) Unsupported), enums, raw-SQL HNSW migration `0006_knowledge_base`.
2. `kb-env-and-shared-types` — env additions (chunk bounds, fetch caps, RAG top-K, embedding
   model, Anthropic extraction model), shared DTOs, strict Zod `OnboardingImportExtraction`.
3. `kb-ingest-rag-module` — NestJS `KnowledgeBaseModule` with URL/file/text controllers,
   chunker, ada-002 embeddings client, `KnowledgeRagService.queryTopK` (HNSW-backed).
4. `kb-onboarding-import` — `/onboarding/auto-import` flow: homepage + /pricing fetch,
   Claude extraction (strict schema), KB seed with `auto_imported` provenance, editable
   `ProductFacts` row; PATCH endpoint for client corrections.
5. `kb-prompt-caching-and-rag-wiring-doc` — barrel exports for feature 06, per-module
   CLAUDE.md, deterministic `prompt-cache-prefix.ts` builder.

## Risks

- PDF/DOCX extraction quality varies; `pdf-parse` + `mammoth` pragmatic for MVP.
- Token counting uses word-count proxy until tiktoken is added later (≤15% overshoot for
  token-dense inputs).
- ada-002 is officially superseded by `text-embedding-3-small`; locked by REQ-022 + research.
- Prisma 6 + raw-SQL HNSW: implementers must NOT run `prisma db push` / `migrate reset`
  without re-applying HNSW.
- SSRF risk on auto-import: mitigate by rejecting non-public IPs (reuse `private-ip.ts`).
- Claude can hallucinate tariffs when `/pricing` is missing — mitigated by surfacing
  result for client correction (REQ-021).
- Multipart upload not yet wired in NestJS bootstrap; in-scope for `kb-ingest-rag-module`.
- Out of scope: SSRF blocklist (DNS-rebind, IPv6, link-local), per-tenant quotas, `stale`
  re-index sweeper.

## Coverage

- REQ-020 → kb-ingest-rag-module
- REQ-021 → kb-onboarding-import
- REQ-022 → kb-prisma-schema, kb-env, kb-ingest
- REQ-023 → kb-prisma-schema, kb-ingest
- KnowledgeSource provenance → kb-prisma-schema, kb-ingest, kb-onboarding-import
- Feature-06 wiring → kb-prompt-caching-and-rag-wiring-doc

---

```yaml
# plan output
tasks:
  - id: kb-prisma-schema-and-hnsw-migration
    title: "Add KnowledgeSource + KnowledgeChunk Prisma models with pgvector HNSW migration"
    description: |
      Add two Prisma models to `services/api/prisma/schema.prisma`:
        - `KnowledgeSource` (Project belongs_to; status enum knowledge_source_status:
          auto_imported | client_added | stale; type enum knowledge_source_type: url | file | text;
          url? filename? mimeType? size? createdAt updatedAt; @@map("knowledge_sources")).
        - `KnowledgeChunk` (Project belongs_to, KnowledgeSource belongs_to;
          ordinal Int; tokenCount Int; content Text; embedding `Unsupported("vector(1536)")`;
          createdAt; @@map("knowledge_chunks"); @@index([projectId]) and @@index([sourceId])).
      Generate a new SQL migration `0006_knowledge_base/migration.sql` that creates both tables with snake_case columns, FKs (cascade on delete), indexes, and a hand-pinned HNSW index:
          CREATE INDEX knowledge_chunks_embedding_hnsw_idx
            ON knowledge_chunks USING hnsw (embedding vector_cosine_ops)
            WITH (m = 16, ef_construction = 64);
      Add the `knowledge_source_status` and `knowledge_source_type` enums via raw SQL (Prisma cannot manage these alongside vector). Replace the `0002_hnsw_index_template/migration.sql` NULL placeholder is NOT required — leave it untouched; the real HNSW lands in 0006.
      Update Project relations to include `knowledgeSources KnowledgeSource[]` and `knowledgeChunks KnowledgeChunk[]`.
    files:
      - services/api/prisma/schema.prisma
      - services/api/prisma/migrations/0006_knowledge_base/migration.sql
    depends_on: []
    verification: |
      - `pnpm -F @ai-revenue-manager/api db:generate` succeeds and emits the two new models.
      - `pnpm -F @ai-revenue-manager/api db:migrate:deploy` applies cleanly against a fresh DB.
      - `\d knowledge_chunks` shows the `embedding` column typed as `vector(1536)` and the HNSW index present.
      - `EXPLAIN (ANALYZE, BUFFERS) SELECT id FROM knowledge_chunks ORDER BY embedding <=> $1 LIMIT 5;` shows `Index Scan using knowledge_chunks_embedding_hnsw_idx`.
    test_spec: |
      - services/api/src/database/knowledge-base-schema.int-spec.ts:
          * After migrate:deploy, asserts `knowledge_sources` and `knowledge_chunks` exist.
          * Asserts `pg_indexes` contains `knowledge_chunks_embedding_hnsw_idx` with `USING hnsw`.
          * Asserts cascade delete: deleting a Project cascades to its KnowledgeSource and KnowledgeChunk rows.
          * Round-trip: insert a KnowledgeChunk with a 1536-dim float[] via raw SQL and read it back.
    intake_ref: "REQ-022, REQ-023"
    constraints:
      - "Vector columns declared as Unsupported('vector(1536)'); HNSW must be created via raw SQL and pinned."
      - "All timestamps TIMESTAMPTZ UTC; UUID v4 ids; snake_case DB names."
    integration: "OpenAI embeddings (ada-002) — schema only stores the 1536-dim vector"

  - id: kb-env-and-shared-types
    title: "Add KB env vars, shared DTOs, and source/status enums"
    description: |
      Update `packages/shared/src/schemas/env.ts`:
        - Add `EMBEDDING_MODEL` (default `text-embedding-ada-002`).
        - Add `KB_CHUNK_MIN_TOKENS` (default 500), `KB_CHUNK_MAX_TOKENS` (default 1000).
        - Add `KB_FETCH_TIMEOUT_MS` (default 10000), `KB_FETCH_MAX_BYTES` (default 5_000_000).
        - Add `KB_RAG_TOP_K` (default 5).
        - Add `ANTHROPIC_EXTRACTION_MODEL` (default `claude-sonnet-4-5-20250929`) for the onboarding-import LLM extraction.
      Run `pnpm generate:env` so `.env.example` is regenerated in lockstep.
      Add to `packages/shared/src/types/`:
        - `knowledge-base.ts` exporting `KnowledgeSourceStatus` (`auto_imported|client_added|stale`),
          `KnowledgeSourceType` (`url|file|text`), `KnowledgeChunkDto`, `KnowledgeSourceDto`,
          `RagQueryResultDto` (`chunkId, sourceId, content, score`).
        - `onboarding-import.ts` exporting Zod schema `OnboardingImportExtraction` with strict shape:
          `{ product_name: string, value_prop: string, tariffs: Array<{name: string, price?: string, summary: string}>, features: Array<{name: string, summary: string}> }`.
      Re-export both from `packages/shared/src/index.ts`.
    files:
      - packages/shared/src/schemas/env.ts
      - packages/shared/src/types/knowledge-base.ts
      - packages/shared/src/types/onboarding-import.ts
      - packages/shared/src/index.ts
      - .env.example
    depends_on: []
    verification: |
      - `pnpm -F @ai-revenue-manager/shared check-types` passes.
      - `pnpm generate:env` exits 0 (lockstep verified).
      - `parseEnv({...})` accepts the new vars at their defaults; rejects e.g. `KB_CHUNK_MIN_TOKENS=-1`.
      - Strict Zod parse of `OnboardingImportExtraction` rejects payloads missing `product_name`, `value_prop`, or with non-array `tariffs`/`features`.
    test_spec: |
      - packages/shared/src/schemas/env.spec.ts (extend): asserts new keys parse with defaults and reject obvious garbage.
      - packages/shared/src/types/onboarding-import.spec.ts: round-trip Zod parse for valid + multiple invalid shapes (extra keys rejected via .strict, missing required fields).
      - packages/shared/src/types/knowledge-base.spec.ts: enum-string round-trip and DTO type compile-checks.
    intake_ref: "REQ-020, REQ-021, REQ-022, REQ-023"
    constraints:
      - "Every env var lives in BOTH the Zod schema AND .env.example; lockstep enforced via pnpm generate:env."

  - id: kb-ingest-rag-module
    title: "Build KnowledgeBase module: ingest (URL/file/text), chunking, ada-002 embeddings, RAG query"
    description: |
      Create `services/api/src/modules/knowledge-base/`:
        - `knowledge-base.module.ts` (imports PrismaModule; exports KnowledgeBaseService and KnowledgeRagService).
        - `knowledge-base.controller.ts` — JWT-auth, project-scoped endpoints under `/api/projects/:projectId/knowledge`:
            POST   /sources/url   { url } → fetches HTML, extracts text, chunks, embeds, stores. 202.
            POST   /sources/file  multipart upload (HTML / PDF / DOCX) → extract → chunk → embed → store. 202.
            POST   /sources/text  { title, content } → chunk → embed → store. 202.
            GET    /sources              → list KnowledgeSource rows with chunk counts.
            DELETE /sources/:sourceId    → cascade-delete chunks; returns 204.
            POST   /sources/:sourceId/reindex → regenerates chunks + embeddings.
        - `knowledge-base.service.ts` — orchestrates ingest pipeline; sets `KnowledgeSource.status = client_added` for these endpoints.
        - `extractors/url.extractor.ts` — fetch with `KB_FETCH_TIMEOUT_MS` + `KB_FETCH_MAX_BYTES`, strip tags, return text. Uses native `fetch` + a minimal HTML→text strip (no headless browser).
        - `extractors/file.extractor.ts` — accepts buffer + mime; `text/html`, `application/pdf`, `application/vnd.openxmlformats-officedocument.wordprocessingml.document` (DOCX). Use `pdf-parse` and `mammoth` (add to services/api/package.json deps).
        - `chunking/chunker.ts` — token-aware splitter targeting 500–1000 tokens per chunk on paragraph boundaries; uses a simple word-count proxy (≈0.75 tokens/word for English) until tiktoken is wired. Export `chunkText(input: string, opts: { min: number; max: number }): string[]`.
        - `embeddings/openai-embeddings.client.ts` — provider for `text-embedding-ada-002` via `OPENAI_API_KEY`; batches up to 96 inputs per request; returns `Float32Array | number[]`. Stores embeddings via raw `INSERT INTO knowledge_chunks ... embedding = $vec::vector` SQL.
        - `rag/knowledge-rag.service.ts` — `queryTopK(projectId: string, embedding: number[], k = KB_RAG_TOP_K): Promise<RagQueryResultDto[]>` using:
            SELECT id, source_id, content, 1 - (embedding <=> $1::vector) AS score
            FROM knowledge_chunks WHERE project_id = $2
            ORDER BY embedding <=> $1::vector LIMIT $3;
          Returns top-K by cosine similarity. Exposed for feature 06 (no HTTP route in this feature; service-level export only).
        - `dto/` — `add-url.dto.ts`, `add-text.dto.ts`, `add-file.dto.ts`, `list-sources.query.dto.ts` (class-validator).
      Wire `KnowledgeBaseModule` into `app.module.ts`. All endpoints respect the `{ data, meta }` envelope; errors via `HttpErrorFilter`.
    files:
      - services/api/src/modules/knowledge-base/knowledge-base.module.ts
      - services/api/src/modules/knowledge-base/knowledge-base.controller.ts
      - services/api/src/modules/knowledge-base/knowledge-base.service.ts
      - services/api/src/modules/knowledge-base/extractors/url.extractor.ts
      - services/api/src/modules/knowledge-base/extractors/file.extractor.ts
      - services/api/src/modules/knowledge-base/chunking/chunker.ts
      - services/api/src/modules/knowledge-base/embeddings/openai-embeddings.client.ts
      - services/api/src/modules/knowledge-base/rag/knowledge-rag.service.ts
      - services/api/src/modules/knowledge-base/dto/add-url.dto.ts
      - services/api/src/modules/knowledge-base/dto/add-text.dto.ts
      - services/api/src/modules/knowledge-base/dto/add-file.dto.ts
      - services/api/src/modules/knowledge-base/dto/list-sources.query.dto.ts
      - services/api/src/app.module.ts
      - services/api/package.json
    depends_on:
      - kb-prisma-schema-and-hnsw-migration
      - kb-env-and-shared-types
    verification: |
      - `pnpm -F @ai-revenue-manager/api lint` and `check-types` pass.
      - `EXPLAIN (ANALYZE) SELECT ... ORDER BY embedding <=> $1::vector LIMIT 5` shows the HNSW index is used (confirmed in test_spec).
      - URL ingest of a known fixture HTML produces ≥1 chunk row, all chunks 500–1000 tokens (last chunk may be short).
      - `KnowledgeRagService.queryTopK` returns at most K rows ordered by descending cosine similarity.
    test_spec: |
      - services/api/src/modules/knowledge-base/chunking/chunker.spec.ts: paragraph-boundary chunking respects min/max bounds; idempotent on identical input; handles oversized paragraphs by hard-splitting.
      - services/api/src/modules/knowledge-base/extractors/url.extractor.spec.ts: nock-mocked HTML; respects timeout; rejects on size cap; strips tags + scripts.
      - services/api/src/modules/knowledge-base/extractors/file.extractor.spec.ts: PDF + DOCX + HTML fixture buffers extract to non-empty text; rejects unknown mimes.
      - services/api/src/modules/knowledge-base/embeddings/openai-embeddings.client.spec.ts: nock-mocked OpenAI v1/embeddings; batching at >96 inputs; 1536-dim shape.
      - services/api/src/modules/knowledge-base/rag/knowledge-rag.service.int-spec.ts (int): seeds 10 chunks with known vectors, queries with a target vector, asserts top-5 by cosine matches expected and EXPLAIN output mentions `knowledge_chunks_embedding_hnsw_idx`.
      - services/api/src/modules/knowledge-base/knowledge-base.e2e-spec.ts: POST /url, /text, /file (multipart) → 202 with KB source row + chunk rows; GET sources lists with chunk counts; DELETE cascades; reindex regenerates chunks (different ordinals/embeddings).
    intake_ref: "REQ-020, REQ-022, REQ-023"
    constraints:
      - "Chunks 500–1000 tokens (REQ-022)."
      - "Top-5 cosine similarity using HNSW; verified via EXPLAIN (REQ-023)."
      - "All scheduled/processed datetimes via Luxon; never new Date(string)."
      - "AES/credential-grade secrets never logged; OpenAI API errors logged without payloads."
    integration: "OpenAI embeddings (ada-002) — services/api → OpenAI API; URL ingest fetches client websites"

  - id: kb-onboarding-import
    title: "Onboarding auto-import: homepage + /pricing fetch, Claude strict-schema extraction, KB seed"
    description: |
      Create `services/api/src/modules/knowledge-base/onboarding-import/`:
        - `onboarding-import.module.ts` (imported by KnowledgeBaseModule; depends on KnowledgeBaseService).
        - `onboarding-import.controller.ts` — JWT-auth:
            POST /api/projects/:projectId/onboarding/auto-import { homepageUrl }
              → fetch homepage + `${homepageUrl}/pricing` (best-effort; `/pricing` 404 is non-fatal),
                run Claude extraction with strict `OnboardingImportExtraction` schema,
                persist a `ProductFacts` record (jsonb on Project? OR a new lightweight table; see below),
                seed a `KnowledgeSource` (status=`auto_imported`, type=`url`) per fetched page,
                kick off chunk + embed via `KnowledgeBaseService`,
                return the extraction result so the client can correct it.
            PATCH /api/projects/:projectId/onboarding/product-facts { ... }
              → upserts the editable product-facts record; re-seeds a derived KB chunk row.
        - `onboarding-import.service.ts` — orchestration + LLM call.
        - `claude-extraction.client.ts` — wraps the Anthropic SDK for the extraction call. Uses `ANTHROPIC_EXTRACTION_MODEL` and `tool_use` / structured-output pattern; validates response against the shared `OnboardingImportExtraction` Zod schema; rejects on validation failure. (Add `@anthropic-ai/sdk` to `services/api/package.json` deps.)
        - `homepage-pricing.fetcher.ts` — wraps URL extractor for two URLs; returns `{ homepageText, pricingText? }`.
        - Add a `ProductFacts` Prisma model (Project belongs_to, jsonb `facts`, `lastEditedAt`); same migration file `0006_knowledge_base` extended OR a separate `0007_product_facts` migration — implementer may choose, prefer extending 0006 for cohesion.
      Persist provenance correctly: `KnowledgeSource.status = 'auto_imported'` (REQ-021); manually-added KB sources from kb-ingest-rag-module use `client_added`.
    files:
      - services/api/src/modules/knowledge-base/onboarding-import/onboarding-import.module.ts
      - services/api/src/modules/knowledge-base/onboarding-import/onboarding-import.controller.ts
      - services/api/src/modules/knowledge-base/onboarding-import/onboarding-import.service.ts
      - services/api/src/modules/knowledge-base/onboarding-import/claude-extraction.client.ts
      - services/api/src/modules/knowledge-base/onboarding-import/homepage-pricing.fetcher.ts
      - services/api/src/modules/knowledge-base/onboarding-import/dto/auto-import.dto.ts
      - services/api/src/modules/knowledge-base/onboarding-import/dto/update-product-facts.dto.ts
      - services/api/prisma/schema.prisma
      - services/api/prisma/migrations/0006_knowledge_base/migration.sql
      - services/api/package.json
    depends_on:
      - kb-ingest-rag-module
    verification: |
      - `pnpm -F @ai-revenue-manager/api lint` and `check-types` pass.
      - POST /onboarding/auto-import returns the extracted struct; KnowledgeSource row exists with `status=auto_imported`, KnowledgeChunk rows exist with valid embeddings.
      - `/pricing` 404 is non-fatal: import succeeds with homepage chunks only.
      - PATCH /onboarding/product-facts updates the row and re-seeds the derived KB chunk.
      - Claude extraction failures (invalid JSON / schema mismatch) surface as 502 with `{ errors: [{ code: 'EXTRACTION_FAILED', message }] }`.
    test_spec: |
      - .../homepage-pricing.fetcher.spec.ts: nock both URLs; verify both happy path and `/pricing` 404 fallback.
      - .../claude-extraction.client.spec.ts: nock-mocked Anthropic; valid response → typed struct; malformed JSON → throws with explicit error code; schema-violating response → throws.
      - .../onboarding-import.service.spec.ts: orchestration test with mocked fetcher + client + KnowledgeBaseService; asserts `auto_imported` status set on created source; ProductFacts row written.
      - .../onboarding-import.e2e-spec.ts: full HTTP flow against test DB with mocked outbound HTTP; asserts response envelope, KB rows, and product-facts row.
    intake_ref: "REQ-021"
    constraints:
      - "Strict Zod schema validation on Claude output; never accept unstructured/loose JSON."
      - "`/pricing` failure must not abort the import."
    integration: "Claude Messages API (extraction) + Homepage + /pricing fetch (services/api → client public website)"

  - id: kb-prompt-caching-and-rag-wiring-doc
    title: "Wire KB module exports + Claude prompt-caching scaffold for downstream feature 06"
    description: |
      Surface `KnowledgeRagService` as an exported provider from `KnowledgeBaseModule` so feature 06 (AI engine) can import it without circular deps. Add `services/api/src/modules/knowledge-base/index.ts` re-exporting:
        - `KnowledgeBaseModule`
        - `KnowledgeRagService` (token + class)
        - `RagQueryResultDto`
      Add a small `services/api/src/modules/knowledge-base/CLAUDE.md` (per-package CLAUDE.md is project convention — see CLAUDE.md:38) documenting:
        - HNSW index pinning policy (must not be dropped by `prisma migrate dev`).
        - Chunk size invariant (500–1000 tokens).
        - Source-status state machine (`auto_imported` → `client_added` only via re-add; `stale` placeholder for re-index work shipped later).
        - How feature 06 should call `KnowledgeRagService.queryTopK`.
      Also add a thin `prompt-cache-prefix.ts` helper that returns the stable prefix (system instructions + project KB facts header) used by both extraction and downstream draft generation. Keep it dependency-free so feature 07 can re-use without circular imports. No Anthropic SDK call here — this is the prefix builder only.
    files:
      - services/api/src/modules/knowledge-base/index.ts
      - services/api/src/modules/knowledge-base/CLAUDE.md
      - services/api/src/modules/knowledge-base/prompt-cache-prefix.ts
    depends_on:
      - kb-ingest-rag-module
      - kb-onboarding-import
    verification: |
      - Importing `KnowledgeRagService` from `services/api/src/modules/knowledge-base` (barrel) compiles.
      - `pnpm -F @ai-revenue-manager/api check-types` passes.
      - `prompt-cache-prefix.ts` has no runtime side effects (pure function).
    test_spec: |
      - services/api/src/modules/knowledge-base/prompt-cache-prefix.spec.ts: deterministic output for same inputs; truncates KB facts above a documented byte cap; exposes a stable header prefix suitable for Claude prompt-caching.
    intake_ref: "REQ-020, REQ-021, REQ-022, REQ-023"
    constraints:
      - "Prompt-cache prefix must be stable + deterministic so Anthropic prompt caching has a hit."

execution_order:
  - kb-prisma-schema-and-hnsw-migration
  - kb-env-and-shared-types
  - kb-ingest-rag-module
  - kb-onboarding-import
  - kb-prompt-caching-and-rag-wiring-doc

risks:
  - "PDF/DOCX text extraction quality varies wildly; pdf-parse and mammoth are pragmatic but may produce noisy chunks for design-heavy PDFs. Acceptable for MVP; document the limitation in module CLAUDE.md."
  - "Token counting uses a word-count proxy until tiktoken is added in a later feature; chunk boundaries may overshoot the 1000-token cap for token-dense (code-heavy) inputs by ≤15%. Tracked as a follow-up; out of scope for this feature."
  - "OpenAI ada-002 is officially superseded by text-embedding-3-small. The release research locks ada-002 (REQ-022 + research §2). If a future migration is desired it requires a re-embed of all chunks; flag as planned re-index work."
  - "Prisma 6 + raw-SQL HNSW: prisma migrate dev --create-only followed by hand edits is the only safe path. Implementers must NOT run prisma db push or migrate reset without restoring the HNSW index, or the next migration generation will silently drop it."
  - "Onboarding auto-import fetches arbitrary client URLs from a request — SSRF risk. Mitigate by rejecting non-public IPs (reuse services/api/src/common/geoip/private-ip.ts) and disallowing redirects to internal hosts. Add to verification."
  - "Claude extraction can hallucinate tariff prices when /pricing is missing. Mitigation: surface result for client correction (REQ-021); do not auto-publish to KB before confirmation. Already designed in."
  - "Multipart file upload is not yet wired in NestJS bootstrap (no Multer config visible in services/api/src/main.ts inspection performed at plan time). Implementer must add Multer body parsing + a 5MB cap consistent with KB_FETCH_MAX_BYTES."
  - "Out-of-scope reminder: SSRF blocklist beyond private-IP rejection (DNS-rebind, IPv6, link-local), per-tenant quota on KB ingest, and KB source stale re-index sweeper are NOT in this feature; track for a later release."

assumptions:
  - "Feature 01 has already shipped: Postgres image is pgvector/pgvector:pg16, CREATE EXTENSION vector is applied (verified at plan time in 0001_init/migration.sql), HNSW template migration 0002 is pinned. This plan only adds the KB-specific HNSW index in 0006."
  - "Feature 02–04 have shipped: Project, ApiKey, TrackedUser, Event, KeyAction models exist (verified). Auth is JWT/passport-jwt; controllers can rely on JwtAuthGuard + @CurrentFounder()."
  - "OpenAI + Anthropic API keys live in env (OPENAI_API_KEY, ANTHROPIC_API_KEY); both already in env.ts + .env.example (verified)."
  - "Multipart upload library (Multer) will be wired in kb-ingest-rag-module; this is in-scope for that task even though it edits a parser config."
  - "REQ-021 'surface result for correction' is satisfied by returning the extracted struct in the auto-import response and exposing PATCH for product-facts; the dashboard UI is built in feature 11 (out of scope here)."
  - "The stale KnowledgeSource status is a placeholder; transitions to stale and re-index sweeping ship in a later release per the goal description."
  - "Per CLAUDE.md, per-module CLAUDE.md files are part of project convention (line 38), so kb-prompt-caching-and-rag-wiring-doc creating one is on-pattern (not new doc creation in the prohibited sense)."

coverage:
  - requirement_id: "REQ-020"
    text: "Knowledge base supports URL, file (HTML/PDF/DOCX), and raw text inputs."
    covered_by: [kb-ingest-rag-module]
  - requirement_id: "REQ-021"
    text: "Onboarding auto-import: homepage + /pricing → Claude strict-schema extraction → KB seed + editable product facts."
    covered_by: [kb-onboarding-import]
  - requirement_id: "REQ-022"
    text: "Chunks 500–1000 tokens; ada-002 (1536-dim) embeddings; pgvector storage."
    covered_by: [kb-prisma-schema-and-hnsw-migration, kb-env-and-shared-types, kb-ingest-rag-module]
  - requirement_id: "REQ-023"
    text: "Top-5 cosine similarity RAG retrieval via HNSW (verified by EXPLAIN)."
    covered_by: [kb-prisma-schema-and-hnsw-migration, kb-ingest-rag-module]
  - requirement_id: "derived: KnowledgeSource provenance"
    text: "KnowledgeSource records (auto_imported | client_added; stale placeholder) with URL/filename + re-index regenerates chunks + embeddings."
    covered_by: [kb-prisma-schema-and-hnsw-migration, kb-ingest-rag-module, kb-onboarding-import]
  - requirement_id: "derived: feature-06 wiring"
    text: "AI engine (feature 06) needs a stable RAG service surface."
    covered_by: [kb-prompt-caching-and-rag-wiring-doc]

lint_commands:
  - "pnpm -F @ai-revenue-manager/api lint"
  - "pnpm -F @ai-revenue-manager/api check-types"
  - "pnpm -F @ai-revenue-manager/shared check-types"

test_commands:
  - "pnpm -F @ai-revenue-manager/api test"
  - "pnpm -F @ai-revenue-manager/api test:int"
  - "pnpm -F @ai-revenue-manager/api test:e2e"
  - "pnpm -F @ai-revenue-manager/shared test"

test_coverage_pct: 1.0
```
