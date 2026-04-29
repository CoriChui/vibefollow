# Summary — feature 11-markitdown-extraction-sidecar

Completed: 2026-04-29
Release: 2026-04-24-foundations
Branch: feature/11 (4 task commits + hook-gate amend; merged into main with --no-ff)
Files changed: 31 (+1411 / -405)

## Goal

Replace the in-process PDF / DOCX / HTML extraction in `services/api/src/modules/knowledge-base/extractors/` with a Python sidecar at `services/markitdown/` that wraps microsoft/markitdown. Sidecar exposes a synchronous `POST /extract` over the docker-compose internal network. v1 covers HTML, PDF, and DOCX with Markdown-structured output feeding the existing chunking + embedding pipeline. SSRF guard stays in services/api (api fetches URLs, sidecar never resolves outbound).

## Success criteria

| # | Criterion | Result |
| --- | --- | --- |
| 1 | services/markitdown/ ships Dockerfile + pinned requirements.txt + POST /extract returning Markdown JSON envelope | passed |
| 2 | docker-compose.yml adds markitdown service on internal network; api resolves via MARKITDOWN_URL wired through Zod env validation | passed |
| 3 | KB ingest paths call sidecar over HTTP; pdf-parse, mammoth, regex HTML stripper removed from package.json + extractors module | passed |
| 4 | SSRF guard preserved in services/api (DNS + isPrivateIp); sidecar performs no outbound URL fetches in v1 | passed |
| 5 | Existing KB e2e tests pass against new pipeline with no fixture-level regressions | passed (21/21 e2e tests green) |
| 6 | Chunk-size invariant (500–1000 tokens; last chunk may be shorter) holds against Markdown output | passed (explicit invariant test added) |

## Business rules

| Rule | Enforced | Method | Evidence |
| --- | --- | --- | --- |
| Chunks 500–1000 tokens (last may be shorter); KB_CHUNK_MIN_TOKENS / KB_CHUNK_MAX_TOKENS preserved against Markdown | yes | app_layer_service | env.ts defaults + explicit token-range invariant test against markdown fixture |
| SSRF guard rejects RFC 1918 / loopback / link-local on URL ingest, before bytes go to sidecar | yes | app_layer_service | url.extractor.ts:50 calls isPrivateIp before fetch; sidecar app/main.py declares no outbound fetches in v1 |

## Tasks

| Task | Commit | Description |
| --- | --- | --- |
| build-markitdown-sidecar | f891eca | Python FastAPI sidecar (Dockerfile, requirements, app/main.py + extract.py, pytest fixtures + 9 cases) |
| wire-compose-and-env | 29c1a4d | docker-compose markitdown service + healthcheck + api depends_on; MARKITDOWN_URL/TIMEOUT_MS in Zod schema; CLAUDE.md package table; lead-side fix for pre-existing drift between env.ts and scripts/generate-env-example.ts (added 7 missing vars: POSTMARK_*, EMAIL_FROM_FALLBACK, UNSUBSCRIBE_*) so .env.example regenerates with all 49 vars |
| replace-file-extractor-with-sidecar-client | affa889 | New MarkitdownClient (Injectable) POSTs multipart to sidecar; file/url extractors delegate (return type Promise<string> preserved); SSRF guard preserved; pdf-parse + mammoth removed from package.json; pdf-parse.d.ts deleted; new error code extractor_unavailable for sidecar network/timeout failures |
| update-onboarding-import-and-e2e | cdae661 | KB e2e + onboarding-import e2e migrated from jest.mock(pdf-parse/mammoth) to NestJS .overrideProvider(MarkitdownClient).useValue(fake) (nock v13 does not intercept Node 20 native fetch). New chunk-invariant e2e test against markdown output. |

## Files changed

- services/markitdown/ (new): Dockerfile, requirements.txt, pyproject.toml, app/{__init__,main,extract}.py, tests/{__init__,test_extract}.py + fixtures/{hello.pdf,hello.docx}
- services/api/src/modules/knowledge-base/: extractors/{markitdown.client.{ts,spec.ts}, file.extractor.{ts,spec.ts}, url.extractor.{ts,spec.ts}}, knowledge-base.{module.ts, service.ts}, knowledge-base.e2e-spec.ts, onboarding-import/{homepage-pricing.fetcher.{ts,spec.ts}, onboarding-import.e2e-spec.ts}
- services/api/src/modules/knowledge-base/pdf-parse.d.ts: deleted
- services/api/package.json: removed pdf-parse + mammoth
- packages/shared/src/schemas/env.{ts,test.ts}: MARKITDOWN_URL + MARKITDOWN_TIMEOUT_MS
- docker-compose.yml: markitdown service + api depends_on
- scripts/generate-env-example.ts: synced inline schema + descriptions to env.ts
- .env.example: regenerated from sync'd schema (49 vars)
- CLAUDE.md: package table row for services/markitdown (port 8080)
- pnpm-lock.yaml: updated after pdf-parse + mammoth removed

## Hook gate

- Ran `git commit --amend --no-edit` against the re-staged feature files in the worktree.
- pre-commit (lint-staged + turbo lint + turbo check-types): all 4 turbo tasks green.
- commit-msg: original message exceeded commitlint header-max-length 100 + body-max-line-length 100; rewritten to comply.
- Final hook-gated commit: cdae661.

## Notes

- New error code `extractor_unavailable` (BadRequestException) is introduced for sidecar network/timeout failures. Suppressed at KnowledgeBaseService.runIngest in line with other extraction errors; API surface unchanged for callers.
- Python sidecar is intentionally NOT a pnpm workspace member; not added to pnpm-workspace.yaml, turbo.json, or tsconfig. Local lint/test of the sidecar uses ruff/black/pytest inside services/markitdown/.
- nock v13 does not intercept Node 20 native fetch (Undici). E2E suites use NestJS DI override (`.overrideProvider(MarkitdownClient).useValue(...)`) instead — cleaner alignment with existing patterns.
- microsoft/markitdown extras pinned to `[pdf,docx]` only (not `[all]`) to avoid onnxruntime + heavy native deps.
