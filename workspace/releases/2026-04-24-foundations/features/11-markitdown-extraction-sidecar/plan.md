# Plan — feature 11-markitdown-extraction-sidecar

Feature: Markitdown extraction sidecar (Python service replaces pdf-parse / mammoth / HTML-regex)
Release: 2026-04-24-foundations
Created: 2026-04-29 (model: opus)
Tasks: 4 · test_coverage_pct: 1.0

## Summary

Four sequential tasks introducing a Python sidecar at `services/markitdown/` that wraps
microsoft/markitdown behind a synchronous `POST /extract` endpoint, wiring it into
docker-compose + Zod env, replacing the in-process `pdf-parse` / `mammoth` / regex HTML
stripper inside the existing extractors with a thin HTTP client (preserving the SSRF
guard in services/api), and updating KB + onboarding-import e2e tests against the new
pipeline. The chunker is content-agnostic so the 500–1000-token chunk invariant is
re-asserted against markdown output.

## Execution order

1. `build-markitdown-sidecar` — `services/markitdown/` Python service: Dockerfile,
   pinned `requirements.txt`, FastAPI app with `POST /extract` + `GET /healthz`,
   pytest suite covering HTML/PDF/DOCX, error envelopes for unsupported mime / empty
   payload. Not a pnpm workspace member.
2. `wire-compose-and-env` — `markitdown` service in `docker-compose.yml` (internal
   network, healthcheck, `depends_on` from api), `MARKITDOWN_URL` + `MARKITDOWN_TIMEOUT_MS`
   added to `packages/shared/src/schemas/env.ts`, `.env.example` regenerated via
   `pnpm generate:env`, `CLAUDE.md` package table updated.
3. `replace-file-extractor-with-sidecar-client` — new `MarkitdownClient` provider POSTs
   multipart to the sidecar; `file.extractor.ts` and `url.extractor.ts` rewritten to
   delegate (existing return type `Promise<string>` preserved, error codes preserved,
   SSRF guard preserved); `pdf-parse` + `mammoth` removed from
   `services/api/package.json`; `pdf-parse.d.ts` deleted; specs migrated to inject a
   fake client.
4. `update-onboarding-import-and-e2e` — `homepage-pricing.fetcher` threads the client
   through; KB and onboarding-import e2e suites swap `pdf-parse`/`mammoth` mocks for
   `nock` interceptors against the sidecar; new chunk-invariant assertion verifies
   500–1000-token chunking holds against markdown.

## Risks

- microsoft/markitdown's full `[all]` extra pulls in heavy native deps (onnxruntime, etc.).
  Pin the minimal extras needed for HTML/PDF/DOCX (likely `markitdown[pdf,docx]`) to keep
  the image small and CI-friendly.
- FastAPI/Starlette default multipart cap is small (~1 MB). Confirm the sidecar accepts
  payloads up to `KB_FETCH_MAX_BYTES` (5 MB default) — set `python-multipart`
  `max_part_size` accordingly or document the cap.
- Removing `pdf-parse` from package.json must be paired with deleting `pdf-parse.d.ts`;
  otherwise `tsc` fails on an unresolved ambient module reference.
- The Python sidecar is not a pnpm workspace member; turbo build/test pipelines do NOT
  cover it. CI integration is intentionally out of scope per the brief — but the
  Dockerfile build must remain green so docker-compose works locally.
- markitdown's PDF backend can hang on malformed PDFs — sidecar must enforce its own
  per-request timeout (e.g., `asyncio.wait_for` around the extract call + uvicorn keep-alive).

## Assumptions

- The chunker in `services/api/src/modules/knowledge-base/chunking/` is content-agnostic
  and operates on a string; markdown flows through unchanged. Token-count proxy is
  `words / 0.75`.
- Existing extractor return type stays `Promise<string>` (now markdown instead of plain
  text). No callers rely on the absence of markdown markers.
- `nock` is already in `services/api` devDependencies — no new test-fixture library needed.
- `.env.example` is auto-generated from the Zod schema (`pnpm generate:env`); env file is
  updated by re-running the generator after the schema change.
- Existing pre-commit hook (`npx lint-staged && npx turbo lint && npx turbo check-types`)
  does not need to gate the Python sidecar; ruff/black/pytest live inside
  `services/markitdown/` and run manually or in a future CI job.
- Docker compose internal hostname `markitdown` resolves from the api container; api uses
  `http://markitdown:8080` in production, `http://localhost:8080` in local dev.

## Coverage

- (criterion-1) Sidecar Dockerfile + requirements.txt + POST /extract → `build-markitdown-sidecar`
- (criterion-2) docker-compose service + Zod env var → `wire-compose-and-env`
- (criterion-3) KB ingest delegates to sidecar; pdf-parse/mammoth/regex removed → `replace-file-extractor-with-sidecar-client`
- (criterion-4) SSRF guard preserved in services/api (sidecar never resolves URLs) → `build-markitdown-sidecar`, `replace-file-extractor-with-sidecar-client`, `update-onboarding-import-and-e2e`
- (criterion-5) KB e2e tests pass against new pipeline → `update-onboarding-import-and-e2e`
- (criterion-6) Chunk-size invariant against markdown output → `update-onboarding-import-and-e2e`

---

```yaml
# plan output
tasks:
  - id: build-markitdown-sidecar
    title: "Build markitdown FastAPI sidecar with Dockerfile and tests"
    description: |
      Create a new Python sidecar at `services/markitdown/` that wraps
      microsoft/markitdown behind a synchronous `POST /extract` endpoint.

      Layout:
        services/markitdown/
          Dockerfile                  # python:3.12-slim, install requirements, EXPOSE 8080, run uvicorn
          requirements.txt            # pinned: markitdown[pdf,docx], fastapi, uvicorn[standard], python-multipart, pytest, httpx, ruff, black
          pyproject.toml              # tool.ruff + tool.black + tool.pytest config (service-local; NOT a pnpm package)
          app/
            __init__.py
            main.py                   # FastAPI app + POST /extract + GET /healthz
            extract.py                # mime -> markitdown converter wrapper; returns Markdown string
          tests/
            __init__.py
            test_extract.py           # pytest cases: HTML, PDF, DOCX, unsupported mime, empty body
          .dockerignore

      Endpoint contract (locked for v1):
        POST /extract
          multipart/form-data:
            file: <bytes>
            mime_type: <string>            # e.g. "application/pdf"
            filename: <string?> (optional)
        Response 200 (JSON envelope):
          { "markdown": "# heading...", "mime_type": "application/pdf", "byteCount": <int> }
        Response 400:
          { "code": "unsupported_mime" | "empty_payload" | "extraction_failed", "message": "..." }

      Supported v1 mime types (mirror current extractor coverage):
        - text/html
        - application/pdf
        - application/vnd.openxmlformats-officedocument.wordprocessingml.document

      Constraints:
        - No outbound URL fetches inside the sidecar (v1).
        - No auth, no shared secret, no caching.
        - Markdown output must preserve headings, lists, and tables (markitdown's default behaviour).
        - The sidecar is NOT a pnpm workspace member; do not add it to pnpm-workspace.yaml or turbo.json.
    files:
      - services/markitdown/Dockerfile
      - services/markitdown/requirements.txt
      - services/markitdown/pyproject.toml
      - services/markitdown/.dockerignore
      - services/markitdown/app/__init__.py
      - services/markitdown/app/main.py
      - services/markitdown/app/extract.py
      - services/markitdown/tests/__init__.py
      - services/markitdown/tests/test_extract.py
    depends_on: []
    verification: |
      - `docker build services/markitdown` succeeds.
      - `pytest` from `services/markitdown/` passes for HTML, PDF, DOCX, unsupported mime, empty body.
      - `ruff check services/markitdown/` and `black --check services/markitdown/` pass.
      - `curl -F file=@fixture.html -F mime_type=text/html http://localhost:8080/extract` returns `{"markdown": "...", ...}`.
      - Unsupported mime (e.g. `image/png`) returns 400 with `code: "unsupported_mime"`.
      - `GET /healthz` returns 200.
    test_spec: |
      - services/markitdown/tests/test_extract.py:
        - extracts HTML to Markdown preserving headings.
        - extracts PDF (small fixture) to Markdown text.
        - extracts DOCX (small fixture) to Markdown text including a list.
        - returns 400 + code=unsupported_mime for image/png.
        - returns 400 + code=empty_payload for zero-byte file.
        - GET /healthz returns 200.
    constraints:
      - "No outbound URL fetches in the sidecar (v1) — api owns SSRF guard and URL fetch."
    integration: "markitdown sidecar (POST /extract)"

  - id: wire-compose-and-env
    title: "Wire markitdown into docker-compose and add MARKITDOWN_URL to Zod env schema"
    description: |
      1. Add a `markitdown` service to `docker-compose.yml`:
         - build context `services/markitdown`
         - exposes 8080 internally (no host port mapping needed for v1; expose only to api)
         - joins network `ai-revenue-manager-internal`
         - healthcheck against `GET /healthz`
         - api service gains `depends_on: { markitdown: { condition: service_healthy } }`
         - api service env adds `MARKITDOWN_URL: http://markitdown:8080`

      2. Add to `packages/shared/src/schemas/env.ts` baseSchema (next to KB block):
         `MARKITDOWN_URL: z.string().url().default('http://localhost:8080')`
         and a separate
         `MARKITDOWN_TIMEOUT_MS: z.coerce.number().int().min(1).default(30000)`.

      3. Run `pnpm generate:env` to regenerate `.env.example` so the new vars appear with the existing
         "Auto-generated" header. Commit the resulting `.env.example`.

      4. Update root `CLAUDE.md` package table by adding a row for `services/markitdown`
         (port 8080, "Markdown extraction sidecar (Python)").

      Do NOT add the Python service to `pnpm-workspace.yaml` or `turbo.json` — it is not a pnpm package.
    files:
      - docker-compose.yml
      - packages/shared/src/schemas/env.ts
      - .env.example
      - CLAUDE.md
    depends_on:
      - build-markitdown-sidecar
    verification: |
      - `docker compose --profile production config` validates without error and lists the markitdown service.
      - `docker compose --profile production up markitdown postgres redis` brings markitdown up healthy.
      - `MARKITDOWN_URL` appears in `.env.example` with the auto-generated header intact.
      - `pnpm generate:env` exits 0 (lockstep check passes).
      - `parseEnv({ ...minimalRequired, MARKITDOWN_URL: 'http://markitdown:8080' })` succeeds.
      - `parseEnv({ ...minimalRequired, MARKITDOWN_URL: 'not-a-url' })` throws.
    test_spec: |
      - packages/shared/src/schemas/env.test.ts (extend existing or add):
        accepts a valid MARKITDOWN_URL; rejects a non-URL; default applied when omitted.
    integration: "markitdown sidecar (POST /extract)"

  - id: replace-file-extractor-with-sidecar-client
    title: "Replace pdf-parse/mammoth/regex in extractors with sidecar HTTP client"
    description: |
      Introduce a thin sidecar client and rewrite both extractors to delegate to it.
      Preserve the existing exported function signatures so callers (knowledge-base.service,
      homepage-pricing.fetcher) need no changes beyond DI wiring.

      1. New: `services/api/src/modules/knowledge-base/extractors/markitdown.client.ts`
         - Class `MarkitdownClient` (Injectable) with
           `extract(buffer: Buffer, mimeType: string, filename?: string): Promise<string>`.
         - POSTs `multipart/form-data` to `${MARKITDOWN_URL}/extract` with
           `MARKITDOWN_TIMEOUT_MS` AbortController timeout.
         - Maps non-200 responses to `BadRequestException` with the same error codes the old
           extractors raised (`file_no_text`, `unsupported_file_type`, `url_no_text`) so existing
           tests/callers see no contract change.
         - Reads `MARKITDOWN_URL` and `MARKITDOWN_TIMEOUT_MS` via `ConfigService<Env, true>`.

      2. Rewrite `extractors/file.extractor.ts`:
         - Keep `SUPPORTED_MIME_TYPES`, `FileInput`, and the `extractFromFile(...)` signature.
         - Drop `pdf-parse`, `mammoth`, and the regex `stripHtml` helper — for ALL three supported
           mimes, normalise mime then call `client.extract(buffer, normalised, filename)`.
         - Throw `BadRequestException` with `code: 'unsupported_file_type'` for anything outside
           the supported set.
         - Throw `BadRequestException` with `code: 'file_no_text'` if the sidecar returns an empty
           markdown string.
         - Decide between (a) `extractFromFile(input, client)` vs (b) re-export from the client class
           — choose ONE approach and apply consistently. Update all call sites.

      3. Rewrite `extractors/url.extractor.ts`:
         - Keep SSRF guard (DNS lookup + `isPrivateIp` from `common/geoip/private-ip.ts`).
         - Keep timeout + maxBytes streaming fetch.
         - REMOVE the `stripHtml` helper.
         - After bytes are buffered, call
           `client.extract(buffer, response.headers.get('content-type') ?? 'text/html', url)`
           and return the markdown.
         - Preserve all existing error codes (`invalid_url`, `invalid_url_scheme`,
           `url_dns_resolution_failed`, `url_ssrf_blocked`, `url_fetch_timeout`, `url_fetch_failed`,
           `url_fetch_error`, `url_too_large`, `url_empty_body`, `url_no_text`).

      4. Wire `MarkitdownClient` as a provider in `KnowledgeBaseModule` and inject into the
         file-upload code path in `knowledge-base.service.ts`. The url path stays in
         `extractFromUrl`; pass the client through from the service layer.

      5. Update unit specs:
         - `extractors/file.extractor.spec.ts`: drop `jest.mock('pdf-parse')`/`jest.mock('mammoth')`,
           inject a fake `MarkitdownClient` whose `extract` returns canned markdown per mime.
           Keep all behavioural assertions (HTML/PDF/DOCX happy paths, charset suffix,
           unsupported-mime errors).
         - `extractors/url.extractor.spec.ts`: keep the SSRF/fetch-error suite as-is, but for happy
           path replace HTML-strip assertions with assertions against the fake client's markdown
           output, and add a new case asserting that `client.extract` is called with the response
           bytes after SSRF passes.

      6. Remove `pdf-parse` and `mammoth` from `services/api/package.json` and delete the
         `services/api/src/modules/knowledge-base/pdf-parse.d.ts` ambient module file.
    files:
      - services/api/src/modules/knowledge-base/extractors/markitdown.client.ts
      - services/api/src/modules/knowledge-base/extractors/markitdown.client.spec.ts
      - services/api/src/modules/knowledge-base/extractors/file.extractor.ts
      - services/api/src/modules/knowledge-base/extractors/file.extractor.spec.ts
      - services/api/src/modules/knowledge-base/extractors/url.extractor.ts
      - services/api/src/modules/knowledge-base/extractors/url.extractor.spec.ts
      - services/api/src/modules/knowledge-base/knowledge-base.module.ts
      - services/api/src/modules/knowledge-base/knowledge-base.service.ts
      - services/api/src/modules/knowledge-base/pdf-parse.d.ts
      - services/api/package.json
    depends_on:
      - wire-compose-and-env
    verification: |
      - `pnpm -F @ai-revenue-manager/api lint` clean.
      - `pnpm -F @ai-revenue-manager/api check-types` clean.
      - `pnpm -F @ai-revenue-manager/api test -- extractors` all green.
      - `grep -R "pdf-parse\|mammoth\|stripHtml" services/api/src` returns zero matches.
      - `services/api/package.json` has no `pdf-parse` or `mammoth` entries; `pnpm install` succeeds
        and lockfile updates.
      - SSRF guard test cases (private IP, loopback, link-local, IPv6 ::1) still reject with
        `url_ssrf_blocked` and do NOT call the markitdown client.
      - Extractors return Markdown (verified by asserting markdown markers like `# ` / list dashes
        from the fake client).
    test_spec: |
      - extractors/markitdown.client.spec.ts: returns markdown on 200; maps 400 unsupported_mime →
        BadRequestException with code 'unsupported_file_type'; AbortController fires after
        MARKITDOWN_TIMEOUT_MS; multipart body contains file bytes + mime_type field.
      - extractors/file.extractor.spec.ts: HTML/PDF/DOCX delegate to client.extract with correct
        mime; unsupported mime rejects WITHOUT calling the client; empty markdown -> file_no_text.
      - extractors/url.extractor.spec.ts: SSRF guard still rejects private IPs without invoking
        client; happy path forwards fetched bytes to client.extract and returns the markdown;
        existing fetch-error codes preserved.
    constraints:
      - "SSRF guard rejects RFC 1918 / loopback / link-local IPs on URL ingest; check stays in services/api before bytes are POSTed to the sidecar."
    integration: "markitdown sidecar (POST /extract)"

  - id: update-onboarding-import-and-e2e
    title: "Update onboarding-import and KB e2e tests against the sidecar pipeline"
    description: |
      1. `services/api/src/modules/knowledge-base/onboarding-import/homepage-pricing.fetcher.ts`:
         - It already calls `extractFromUrl`. After task `replace-file-extractor-with-sidecar-client`,
           that function takes the markitdown client as an arg (or via DI). Update the fetcher to
           pass the injected `MarkitdownClient` through to `extractFromUrl`. SSRF guard stays inside
           `extractFromUrl`.
         - No protocol or output-format change at this layer — the fetcher returns markdown now
           instead of plain text, but the chunker downstream is content-agnostic.

      2. `homepage-pricing.fetcher.spec.ts`: replace HTML-fixture-based assertions with dual
         mocking — keep the dns mock, but stub the `MarkitdownClient` injection to return canned
         markdown for homepage and pricing fetches. Verify soft-miss behaviour for pricing remains
         intact.

      3. `services/api/src/modules/knowledge-base/knowledge-base.e2e-spec.ts`:
         - Drop `jest.mock('pdf-parse')` and `jest.mock('mammoth')`.
         - Add `nock` interceptor for `http://localhost:8080/extract` (or whatever default the test
           env sets) that returns canned markdown for the file-upload and url-ingest tests.
         - Set `process.env.MARKITDOWN_URL` to the nock-intercepted URL in the env-bootstrap block.
         - Keep all existing behavioural assertions: 202 on file upload, 202 on url, 400 on invalid
           URL, 404 on cross-tenant access, list with chunkCount, delete cascade, reindex.
         - Add ONE new assertion that an ingested chunk's content contains markdown (e.g. starts
           with `#` or contains `- ` for a list) — this is the chunk-invariant proof against
           markdown output.

      4. `services/api/src/modules/knowledge-base/onboarding-import/onboarding-import.e2e-spec.ts`:
         - Same nock-based replacement of the old fixtures.

      5. Verify chunk-size invariant against markdown:
         - In the e2e test, ingest a markdown fixture (~3000 words) through the file path and
           assert each resulting chunk has `tokenCount >= KB_CHUNK_MIN_TOKENS` except possibly the
           last; all chunks have `tokenCount <= KB_CHUNK_MAX_TOKENS`. This covers REQ-022 against
           the new pipeline.
    files:
      - services/api/src/modules/knowledge-base/onboarding-import/homepage-pricing.fetcher.ts
      - services/api/src/modules/knowledge-base/onboarding-import/homepage-pricing.fetcher.spec.ts
      - services/api/src/modules/knowledge-base/onboarding-import/onboarding-import.e2e-spec.ts
      - services/api/src/modules/knowledge-base/knowledge-base.e2e-spec.ts
    depends_on:
      - replace-file-extractor-with-sidecar-client
    verification: |
      - `pnpm -F @ai-revenue-manager/api test:e2e -- knowledge-base` green.
      - `pnpm -F @ai-revenue-manager/api test:e2e -- onboarding-import` green.
      - `pnpm -F @ai-revenue-manager/api test -- homepage-pricing.fetcher` green.
      - The e2e suite NEVER imports `pdf-parse` or `mammoth` (grep returns zero in the spec files).
      - The chunk-size invariant assertion passes against markdown input.
      - SSRF guard tests in onboarding-import e2e still reject private IPs.
    test_spec: |
      - knowledge-base.e2e-spec.ts: file upload uses nock-mocked sidecar; ingested chunks contain
        markdown markers; chunk tokenCount within [KB_CHUNK_MIN_TOKENS, KB_CHUNK_MAX_TOKENS] (last
        chunk allowed shorter).
      - onboarding-import.e2e-spec.ts: homepage + pricing flows route through MarkitdownClient via
        nock.
      - homepage-pricing.fetcher.spec.ts: pricing soft-miss preserved when nock returns 502 for
        /pricing.
    constraints:
      - "Chunks 500–1000 tokens (last chunk may be shorter); enforced via env vars KB_CHUNK_MIN_TOKENS / KB_CHUNK_MAX_TOKENS — preserved against Markdown output."
      - "SSRF guard stays in services/api: check before bytes are POSTed to the sidecar."
    integration: "markitdown sidecar (POST /extract)"

execution_order:
  - build-markitdown-sidecar
  - wire-compose-and-env
  - replace-file-extractor-with-sidecar-client
  - update-onboarding-import-and-e2e

risks:
  - "microsoft/markitdown's pip release pulls in heavy native deps via [all]. Pin the minimal extras (likely markitdown[pdf,docx]) to keep the image small and CI-friendly."
  - "FastAPI multipart bodies have a default size cap (Starlette default ~1 MB). Confirm the sidecar accepts payloads up to KB_FETCH_MAX_BYTES (5 MB default) — set python-multipart max_part_size accordingly or document the cap."
  - "Removing pdf-parse from package.json must be paired with deleting pdf-parse.d.ts; otherwise tsc will fail with an unresolved ambient module reference."
  - "The Python sidecar is not a pnpm workspace member; turbo build/test pipelines do NOT cover it. CI integration for the Python service is intentionally out of scope per the brief — but keep the Dockerfile build green so docker-compose works locally."
  - "Markitdown's PDF backend can hang on malformed PDFs — sidecar must enforce its own per-request timeout (e.g., asyncio.wait_for around the extract call + uvicorn keep-alive)."

assumptions:
  - "The chunker in `chunking/` is content-agnostic and operates on a string; markdown output flows through unchanged. Token-count proxy is `words / 0.75`."
  - "Existing extractor return type stays `Promise<string>` (now markdown instead of plain text). No callers rely on the absence of markdown markers."
  - "`nock` is already in services/api devDependencies and is the chosen tool for HTTP-level test isolation; no new test-fixture library needed."
  - ".env.example is auto-generated by `pnpm generate:env` from the Zod schema, so the env file is updated by running the generator after adding the new var to the schema."
  - "The existing pre-commit hook (`npx lint-staged && npx turbo lint && npx turbo check-types`) does not need to gate the Python sidecar; ruff/black/pytest live inside `services/markitdown/` and are run manually or in a future CI job."
  - "Docker compose internal hostname `markitdown` resolves from the api container; api uses `http://markitdown:8080` in production, `http://localhost:8080` in local dev."

coverage:
  - requirement_id: "(criterion-1)"
    text: "services/markitdown/ ships a Dockerfile, pinned requirements.txt, and a service exposing POST /extract that accepts file bytes + mime type and returns the extracted Markdown text in a JSON envelope."
    covered_by: [build-markitdown-sidecar]
  - requirement_id: "(criterion-2)"
    text: "docker-compose.yml adds the markitdown service on the internal network; services/api resolves it by service name via a new env var (e.g., MARKITDOWN_URL) wired through @ai-revenue-manager/shared Zod env validation."
    covered_by: [wire-compose-and-env]
  - requirement_id: "(criterion-3)"
    text: "KB ingest paths (file upload + URL) in services/api call the sidecar over HTTP; pdf-parse, mammoth, and the regex HTML stripper are removed from services/api/package.json and the extractors module."
    covered_by: [replace-file-extractor-with-sidecar-client]
  - requirement_id: "(criterion-4)"
    text: "SSRF guard for URL ingest is preserved: services/api resolves the hostname, rejects private IPs via common/geoip/private-ip.ts, fetches the bytes, and forwards them to the sidecar. The sidecar does not perform outbound URL fetches in v1."
    covered_by: [build-markitdown-sidecar, replace-file-extractor-with-sidecar-client, update-onboarding-import-and-e2e]
  - requirement_id: "(criterion-5)"
    text: "Existing KB e2e tests (services/api/src/modules/knowledge-base/knowledge-base.e2e-spec.ts) pass against the new pipeline with no fixture-level regressions."
    covered_by: [update-onboarding-import-and-e2e]
  - requirement_id: "(criterion-6)"
    text: "Chunk-size invariant (500–1000 tokens, last chunk may be shorter, controlled by KB_CHUNK_MIN_TOKENS / KB_CHUNK_MAX_TOKENS) still holds against the Markdown output."
    covered_by: [update-onboarding-import-and-e2e]

lint_commands:
  - "pnpm -F @ai-revenue-manager/shared lint"
  - "pnpm -F @ai-revenue-manager/api lint"
  - "pnpm -F @ai-revenue-manager/api check-types"

test_commands:
  - "pnpm -F @ai-revenue-manager/shared test"
  - "pnpm -F @ai-revenue-manager/api test"
  - "pnpm -F @ai-revenue-manager/api test:e2e"

test_coverage_pct: 1.0
```
