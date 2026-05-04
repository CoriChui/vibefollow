# Plan — Feature 04: mcp-stdio-mvp

Generated: 2026-05-04 by YOLO plan agent (opus). Source-of-truth structured YAML at the end.

## Strategy

Standalone npm-publishable `@ai-followups/mcp` MCP server + ApiKey schema extension + loopback endpoints in services/api + UI surface. 5 sequential tasks because each layer feeds the next.

| # | Task | Tree | Depends on |
|---|---|---|---|
| 1 | api-keys-mcp-schema-and-issuance | services/api/src/modules/api-keys + prisma migration | — |
| 2 | mcp-loopback-endpoints | services/api/src/modules/mcp-loopback (new) | 1 |
| 3 | mcp-stdio-service | services/mcp (new package) | 2 |
| 4 | mcp-rate-limit | services/api/src/modules/mcp-loopback + services/mcp/src/loopback | 3 |
| 5 | mcp-keys-ui-and-smoke | apps/web + services/api/src/modules/agent-actions + services/mcp/SMOKE.md | 4 |

## Architectural decisions baked in

- **Use existing `agent_actions` table** with `surface: 'mcp_stdio'` per resolved Q2 — NOT a new `mcp_audit_log` table (the goal text mentions one, but the canonical decision overrides). agent_actions already shipped in feature 01.
- **Tool DEFINITIONS duplicated** between `services/api/src/modules/chat/tools/` (in-process) and `services/mcp/src/tools/` (loopback) — services/mcp can't import services/api code into the npm-published bundle (would pull NestJS + Prisma). **`tools-parity.spec.ts`** asserts identical Zod-derived schemas to prevent drift.
- **Loopback model** — services/mcp tool handlers POST to `/api/internal/mcp/tools/:name` so business logic, validation, metering, audit ALL stay centralized in services/api.
- **PII masking enforced at loopback boundary** (services/api), NOT in services/mcp — same mask applies if any future client calls the same endpoints.
- **NestJS standalone via tsup ESM bundle** with `noExternal: ['@ai-revenue-manager/mcp-tools']` so the published bundle has zero workspace symlink dependencies. Fallback documented if Reflect-metadata bundling breaks.
- **Settings as anchored sections** (no Tabs primitive) — Tabs is a greenfield component; building it for one feature is scope creep. The UI section is added under `/projects/settings#mcp-keys`.
- **CI publish to npm DEFERRED** per success_criterion 8 — only build pipeline lands in this feature; first publish is manual on tag.
- **API key prefix discrimination** — keep `sk_…` for ingest, add `AF_MCP_…` for MCP. ApiKeyGuard branches by prefix; cross-type usage returns 403 `forbidden_key_type`.
- **Last-used debounce** — `last_used_at` updated best-effort, skipped if updated within 60s to avoid write storms.

## Public surfaces

**Backend** (`services/api/src/modules/`):
- `api-keys/` — extended with MCP key issuance: POST/GET/DELETE `/projects/:projectId/mcp-keys`
- `mcp-loopback/` (new) — POST `/api/internal/mcp/tools/:toolName`, POST `/api/internal/mcp/resources/read`; McpKeyAuthGuard, PII mask, rate limit
- `agent-actions/` (new) — GET `/projects/:projectId/agent-actions?surface=mcp_stdio&limit=50` for the activity timeline

**`services/mcp/`** (new package):
- `bin: ai-followups-mcp` → `node dist/cli.js`
- 4 tools: `af_list_users`, `af_get_user_profile`, `af_get_metrics`, `af_search_kb` (loopback)
- 6 resources: `af://projects`, `af://project/{id}`, `af://project/{id}/drafts`, `af://draft/{id}`, `af://user/{id}/profile`, `af://project/{id}/metrics/weekly`
- 2 prompts: `af_summarize_my_week`, `af_audit_user_lifecycle`
- README.md (Claude Desktop config snippet) + SMOKE.md (operator runbook)

**Frontend** (`apps/web/src/`):
- New `components/mcp-keys-section.tsx` (issue/list/revoke + copy-to-clipboard plaintext + scope checkboxes)
- New `components/claude-activity-timeline.tsx` (last 50 mcp_stdio agent_actions, polled 30s)
- Wired into `routes/projects/settings.tsx` as anchored sections

## New env vars

- `MCP_RATE_LIMIT_TOOL_PER_MIN` (default 60) and `MCP_RATE_LIMIT_KEY_PER_HOUR` (default 600) — added to `packages/shared/src/schemas/env.ts`
- `AF_API_BASE_URL` on services/mcp side — read directly from `process.env` (services/mcp does NOT import shared)

## Risks (excerpt)

- Tool-schema parity drift between services/api and services/mcp — mitigated by `tools-parity.spec.ts` asserting identical JSON-schema serialization
- tsup-bundled NestJS may have Reflect-metadata issues — fallback is to drop NestJS DI from services/mcp (~80 LOC rewrite)
- ApiKey.lastUsedAt write storms — 60s debounce
- PII-mask scope-allowlist drift — single-source-of-truth `MCP_SCOPES` const
- Cross-project resource URI security — explicit test required (founder owns both A and B; A's key must reject B's URIs)

## Verification commands

- Lint + types: `pnpm lint`, `pnpm check-types`
- Tests: `pnpm --filter ./services/api test`, `pnpm --filter ./services/mcp test`
- Build: `pnpm --filter ./services/mcp build` (must produce shebang'd executable dist/cli.js)
- Manual smoke per `services/mcp/SMOKE.md` (criterion 6)

---

```yaml
# plan output (verbatim from opus plan agent — see release-run summary for the rendered version above)
# NOTE: full structured task definitions, verification, test_spec, coverage etc. live in the
# plan agent's output. The orchestrator parses tasks[] from the YAML below.

tasks:
  - id: api-keys-mcp-schema-and-issuance
    title: "Extend ApiKey with keyType/scopes/lastUsedAt; add MCP-key issuance + auth"
    files:
      - services/api/prisma/schema.prisma
      - services/api/prisma/migrations/<timestamp>_api_keys_mcp_extension/migration.sql
      - services/api/src/modules/api-keys/api-key.service.ts
      - services/api/src/modules/api-keys/api-key.service.spec.ts
      - services/api/src/modules/api-keys/api-keys.module.ts
      - services/api/src/modules/api-keys/mcp-key.controller.ts
      - services/api/src/modules/api-keys/mcp-keys.e2e-spec.ts
      - services/api/src/modules/api-keys/dto/issue-mcp-key.dto.ts
      - services/api/src/modules/api-keys/crypto/api-key-generator.ts
      - services/api/src/modules/api-keys/crypto/api-key-generator.spec.ts
      - services/api/src/modules/ingest/guards/api-key.guard.ts
      - services/api/src/modules/ingest/guards/api-key.guard.spec.ts
    depends_on: []
    constraints:
      - "MCP keys cannot be used for event ingestion endpoints. Cross-type usage returns 403 forbidden_key_type."
      - "MCP server validates the API key on EVERY call (no caching). Revocation takes effect within seconds."

  - id: mcp-loopback-endpoints
    title: "Internal MCP loopback endpoints + PII masking + agent_actions logging"
    files:
      - services/api/src/modules/mcp-loopback/mcp-loopback.module.ts
      - services/api/src/modules/mcp-loopback/mcp-loopback.controller.ts
      - services/api/src/modules/mcp-loopback/mcp-loopback.controller.spec.ts
      - services/api/src/modules/mcp-loopback/mcp-loopback.service.ts
      - services/api/src/modules/mcp-loopback/mcp-loopback.service.spec.ts
      - services/api/src/modules/mcp-loopback/mcp-key-auth.guard.ts
      - services/api/src/modules/mcp-loopback/mcp-key-auth.guard.spec.ts
      - services/api/src/modules/mcp-loopback/pii-mask.ts
      - services/api/src/modules/mcp-loopback/pii-mask.spec.ts
      - services/api/src/modules/mcp-loopback/mcp-resources.registry.ts
      - services/api/src/modules/mcp-loopback/mcp-resources.registry.spec.ts
      - services/api/src/modules/mcp-loopback/mcp-loopback.e2e-spec.ts
      - services/api/src/modules/mcp-loopback/dto/invoke-tool.dto.ts
      - services/api/src/modules/mcp-loopback/dto/read-resource.dto.ts
      - services/api/src/app.module.ts
    depends_on: [api-keys-mcp-schema-and-issuance]
    constraints:
      - "Tracked-user emails PII-masked unless users:read:pii scope granted"
      - "MCP key = single project; cross-project URI must 403"
      - "agent_actions row written for every tool/resource call (surface='mcp_stdio')"

  - id: mcp-stdio-service
    title: "services/mcp NestJS standalone with stdio transport, tools, resources, prompts"
    files:
      - services/mcp/package.json
      - services/mcp/tsconfig.json
      - services/mcp/tsup.config.ts
      - services/mcp/src/cli.ts
      - services/mcp/src/mcp-server.module.ts
      - services/mcp/src/mcp-server.bootstrap.ts
      - services/mcp/src/loopback/loopback-http.client.ts
      - services/mcp/src/loopback/loopback-http.client.spec.ts
      - services/mcp/src/tools/index.ts
      - services/mcp/src/tools/af-list-users.tool.ts
      - services/mcp/src/tools/af-get-user-profile.tool.ts
      - services/mcp/src/tools/af-get-metrics.tool.ts
      - services/mcp/src/tools/af-search-kb.tool.ts
      - services/mcp/src/tools/tools-parity.spec.ts
      - services/mcp/src/resources/index.ts
      - services/mcp/src/resources/resources.spec.ts
      - services/mcp/src/prompts/index.ts
      - services/mcp/src/prompts/prompts.spec.ts
      - services/mcp/src/error-mapping.ts
      - services/mcp/src/error-mapping.spec.ts
      - services/mcp/jest.config.cjs
      - services/mcp/jest.setup.cjs
      - services/mcp/README.md
      - turbo.json
    depends_on: [mcp-loopback-endpoints]

  - id: mcp-rate-limit
    title: "Per-key + per-tool rate limiting on loopback (Redis token bucket)"
    files:
      - services/api/src/modules/mcp-loopback/mcp-rate-limit.service.ts
      - services/api/src/modules/mcp-loopback/mcp-rate-limit.service.spec.ts
      - services/api/src/modules/mcp-loopback/mcp-rate-limit.guard.ts
      - services/api/src/modules/mcp-loopback/mcp-rate-limit.guard.spec.ts
      - services/api/src/modules/mcp-loopback/mcp-loopback.controller.ts
      - services/api/src/modules/mcp-loopback/mcp-loopback.module.ts
      - services/mcp/src/loopback/loopback-http.client.ts
      - services/mcp/src/error-mapping.ts
      - services/mcp/src/error-mapping.spec.ts
      - packages/shared/src/schemas/env.ts
      - .env.example
    depends_on: [mcp-stdio-service]
    constraints:
      - "Rate limit: 60 calls/min per tool, 600/hour per key. Errors return MCP -32000 with retryAfter."

  - id: mcp-keys-ui-and-smoke
    title: "MCP keys UI section + Claude activity timeline + manual smoke doc"
    files:
      - apps/web/src/routes/projects/settings.tsx
      - apps/web/src/routes/projects/settings.test.tsx
      - apps/web/src/lib/api.ts
      - apps/web/src/components/mcp-keys-section.tsx
      - apps/web/src/components/mcp-keys-section.test.tsx
      - apps/web/src/components/claude-activity-timeline.tsx
      - apps/web/src/components/claude-activity-timeline.test.tsx
      - services/api/src/modules/agent-actions/agent-actions.module.ts
      - services/api/src/modules/agent-actions/agent-actions.controller.ts
      - services/api/src/modules/agent-actions/agent-actions.controller.e2e-spec.ts
      - services/api/src/modules/agent-actions/agent-actions.service.ts
      - services/api/src/modules/agent-actions/agent-actions.service.spec.ts
      - services/api/src/app.module.ts
      - services/mcp/SMOKE.md
      - .gitlab-ci.yml
    depends_on: [mcp-rate-limit]

execution_order:
  - api-keys-mcp-schema-and-issuance
  - mcp-loopback-endpoints
  - mcp-stdio-service
  - mcp-rate-limit
  - mcp-keys-ui-and-smoke

lint_commands:
  - pnpm lint
  - pnpm check-types

test_commands:
  - pnpm --filter ./services/mcp test
  - pnpm --filter ./services/api test

test_coverage_pct: 1.0
```
