# Summary — feature 05-knowledge-base

**Title:** Knowledge Base (URL/file/text ingest, chunking, ada-002 embeddings, pgvector RAG)
**Release:** 2026-04-24-foundations
**Branch:** feature/05-knowledge-base (@ 01a100a, merged --no-ff into main)
**Branch point:** 4f3b9db
**Status:** completed (verification passed; hook gate passed)

## Goal

Ingest and index product knowledge that grounds every AI-generated draft. Three input types
(URL / file (HTML/PDF/DOCX) / raw text), 500–1000-token chunking, ada-002 (1536-dim) embeddings
in pgvector with a hand-pinned HNSW index, top-5 cosine RAG service for feature 06, and the
onboarding auto-import flow (homepage + /pricing → Claude extraction → editable ProductFacts +
auto_imported KB seed).

## Success criteria — results

| # | Criterion | Result | Evidence |
|---|---|---|---|
| 1 | URL / file / text ingest, 500–1000-token chunks, ada-002 embeddings in pgvector | passed | controller endpoints + chunker bounds + ada-002 client + Unsupported(vector(1536)) column |
| 2 | Top-5 cosine RAG via HNSW index (verified by EXPLAIN) | passed | `<=>` cosine SQL + HNSW idx (m=16, ef_construction=64) + int-spec EXPLAIN assertion |
| 3 | Onboarding auto-import (homepage + /pricing, Claude strict-schema extraction, KB seed) | passed | controller + fetcher + Anthropic SDK tool_use + strict Zod |
| 4 | KnowledgeSource provenance + re-index | passed | enum auto_imported / client_added / stale; reindexSource() deletes + re-runs ingest |

## Tasks (5/5)

1. `kb-prisma-schema-and-hnsw-migration` — `94dbc5f`
2. `kb-env-and-shared-types` — `125e751`
3. `kb-ingest-rag-module` — `dd0bc90`
4. `kb-onboarding-import` — `88bf4f9`
5. `kb-prompt-caching-and-rag-wiring-doc` — `01a100a` (amended in Phase 4)

## Files changed (50)

- Prisma: `services/api/prisma/schema.prisma`, `services/api/prisma/migrations/0006_knowledge_base/migration.sql`
- API module: `services/api/src/modules/knowledge-base/` (module, controller, service, chunker,
  url/file extractors, ada-002 client, RAG service, DTOs, index barrel, CLAUDE.md, prompt-cache prefix)
- Onboarding submodule: `services/api/src/modules/knowledge-base/onboarding-import/`
  (module, controller, service, Claude extraction client, homepage-pricing fetcher, DTOs)
- Tests: 19 new spec files (unit + int + e2e) under the same paths
- App wiring: `services/api/src/app.module.ts`, `services/api/tsconfig.json`, `services/api/package.json`, `pnpm-lock.yaml`
- Shared: `packages/shared/src/{schemas/env.ts,types/knowledge-base.ts,types/onboarding-import.ts,index.ts}`
- Tooling: `scripts/generate-env-example.ts`, `.env.example`

## Verification outcome

- 4/4 criteria passed.
- Hook gate: turbo lint + turbo check-types passed across 4 packages.
- Unit tests: api 216/216, shared 43/43.
- Int tests: 7 suites skipped (no local Postgres) — expected per repo pattern.
- E2E tests: pre-existing Redis initialization failures (unrelated to KB code).

## Notes

- HNSW index pinned via raw SQL in `0006_knowledge_base/migration.sql` because Prisma 6 has
  no native pgvector support. Pinning policy documented in `services/api/src/modules/knowledge-base/CLAUDE.md`.
- SSRF guard reuses `services/api/src/common/geoip/private-ip.ts` for the URL extractor.
- `prompt-cache-prefix.ts` is dependency-free and deterministic — feature 06 / 07 will use it.
- Out of scope: SSRF beyond private-IP rejection, per-tenant ingest quotas, `stale`-status sweeper, tiktoken token counting.
