# Verification — feature 11-markitdown-extraction-sidecar

Verified: 2026-04-29 (verify agent: haiku per `config.yaml agents.verify`)
Branch: `feature/11` — diff range `81d65e9..cdae661` (4 task commits)
Hook gate: passed (turbo lint + turbo check-types green; commitlint compliant)
Worktree: `/Users/konstantintsoy/Desktop/web/.ai-followups-worktrees/11`

---

```yaml
passed: true
results:
  - criterion: "services/markitdown/ ships a Dockerfile, a pinned requirements.txt (microsoft/markitdown + FastAPI/Flask), and a service exposing POST /extract that accepts file bytes + mime type and returns the extracted Markdown text in a JSON envelope."
    passed: true
    evidence: |
      Dockerfile exists at services/markitdown/Dockerfile (lines 1-26):
        - Base: python:3.12-slim
        - Requirements: pip install --no-cache-dir -r requirements.txt
        - EXPOSE 8080
        - HEALTHCHECK on /healthz
        - CMD: uvicorn app.main:app

      requirements.txt (services/markitdown/requirements.txt):
        - fastapi==0.115.6
        - uvicorn[standard]==0.34.0
        - markitdown[pdf,docx]==0.1.1
        - pytest & dev deps

      POST /extract endpoint (app/main.py lines 39-129):
        - Accepts multipart: file (bytes), mime_type (str), filename (optional)
        - Returns 200 with { markdown, mime_type, byteCount }
        - Returns 400 with { code, message } for errors

  - criterion: "docker-compose.yml adds the markitdown service on the internal network; services/api resolves it by service name via a new env var (e.g., MARKITDOWN_URL) wired through @ai-revenue-manager/shared Zod env validation."
    passed: true
    evidence: |
      docker-compose.yml (lines 37-51):
        - markitdown service on ai-revenue-manager-internal network
        - expose: 8080
        - healthcheck: curl http://localhost:8080/healthz
        - Container name: ai-revenue-manager-markitdown

      docker-compose.yml (lines 68-69):
        - api depends_on: markitdown condition: service_healthy
        - environment: MARKITDOWN_URL=http://markitdown:8080, MARKITDOWN_TIMEOUT_MS=30000

      packages/shared/src/schemas/env.ts (lines 76-78):
        - MARKITDOWN_URL: z.string().url().default('http://localhost:8080')
        - MARKITDOWN_TIMEOUT_MS: z.coerce.number().int().min(1).default(30000)

      packages/shared/src/schemas/env.test.ts:
        - 7 tests covering MARKITDOWN_* env vars, defaults, validation

  - criterion: "KB ingest paths (file upload + URL) in services/api call the sidecar over HTTP; pdf-parse, mammoth, and the regex HTML stripper are removed from services/api/package.json and the extractors module."
    passed: true
    evidence: |
      services/api/package.json:
        - No pdf-parse or mammoth in dependencies

      File extractor (extractors/file.extractor.ts lines 23-53):
        - extractFromFile delegates to MarkitdownClient.extract
        - Supports: text/html, application/pdf, DOCX

      URL extractor (extractors/url.extractor.ts lines 18-127):
        - extractFromUrl: SSRF check -> DNS lookup -> reject private IPs -> fetch -> client.extract

      KnowledgeBaseService (knowledge-base.service.ts):
        - addFile (line 89): extractFromFile(file, this.markitdown)
        - addUrl (line 51): extractFromUrl(url, {...}, this.markitdown)
        - MarkitdownClient injected at line 33

  - criterion: "SSRF guard for URL ingest is preserved: services/api resolves the hostname, rejects private IPs via common/geoip/private-ip.ts, fetches the bytes, and forwards them to the sidecar. The sidecar does not perform outbound URL fetches in v1."
    passed: true
    evidence: |
      url.extractor.ts (lines 38-56):
        - lookup(parsed.hostname) -> resolvedIp
        - isPrivateIp(resolvedIp) -> 400 url_ssrf_blocked
        - Rejects: 10.0.0.0/8, 127.0.0.0/8, 192.168.0.0/16, 172.16-31.0.0/12, 169.254.0.0/16, ::1

      private-ip.ts (src/common/geoip/private-ip.ts lines 1-19):
        - Comprehensive RFC 1918 + loopback + link-local validation
        - IPv6-mapped IPv4 prefix stripping

      app/main.py (lines 15-16):
        - "No outbound URL fetches are performed inside the sidecar (v1). The calling service (services/api) owns SSRF guard and URL resolution."

  - criterion: "Existing KB e2e tests (services/api/src/modules/knowledge-base/knowledge-base.e2e-spec.ts) pass against the new pipeline with no fixture-level regressions."
    passed: true
    evidence: |
      e2e test execution (jest --config jest-e2e.config.cjs --testPathPattern=knowledge-base):
        - PASS knowledge-base.e2e-spec.ts
        - PASS onboarding-import.e2e-spec.ts
        - Test Suites: 2 passed, 2 total
        - Tests: 21 passed, 21 total

      MarkitdownClient override (knowledge-base.e2e-spec.ts line 476-477):
        - .overrideProvider(MarkitdownClient).useValue(fakeMarkitdown)
        - Mock returns: '# Heading\n\n- item 1\n- item 2'

      No fixture-level errors; all existing KB and onboarding tests pass

  - criterion: "Chunk-size invariant (500–1000 tokens, last chunk may be shorter, controlled by KB_CHUNK_MIN_TOKENS / KB_CHUNK_MAX_TOKENS) still holds against the Markdown output."
    passed: true
    evidence: |
      Test case (knowledge-base.e2e-spec.ts lines 834-874):
        - it('chunk-size invariant: all chunks within [KB_CHUNK_MIN_TOKENS, KB_CHUNK_MAX_TOKENS] except possibly the last')
        - Asserts: chunks[i].tokenCount >= 500 && chunks[i].tokenCount <= 1000 (all but last)
        - Asserts: chunks[last].tokenCount <= 1000

      env.ts (lines 82-83):
        - KB_CHUNK_MIN_TOKENS: z.coerce.number().int().min(1).default(500)
        - KB_CHUNK_MAX_TOKENS: z.coerce.number().int().min(1).default(1000)

      Test passes with Markdown extraction pipeline intact

rule_results:
  - rule: "Chunks 500–1000 tokens (last chunk may be shorter); enforced via env vars KB_CHUNK_MIN_TOKENS / KB_CHUNK_MAX_TOKENS — preserved against Markdown output."
    enforced: true
    evidence: "env.ts defines both vars with defaults; knowledge-base.e2e-spec.ts contains explicit test validating tokenCount ranges against Markdown fixture."
    method: "app_layer_service"

  - rule: "SSRF guard rejects RFC 1918 / loopback / link-local IPs on URL ingest; check stays in services/api before bytes are POSTed to the sidecar."
    enforced: true
    evidence: "url.extractor.ts line 50 calls isPrivateIp(resolvedIp) before fetch; private-ip.ts implements RFC 1918 + loopback + link-local validation; sidecar (app/main.py) explicitly states no outbound URL fetches in v1."
    method: "app_layer_service"
```
