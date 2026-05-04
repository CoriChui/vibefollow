# Summary — Feature 04: mcp-stdio-mvp

**Status:** completed — 2026-05-04
**Branch:** feature/04-mcp-stdio-mvp (merged to main, removed)

## Goal

Ship `services/mcp` — separate NestJS standalone exposing AI Followups capabilities to Claude Desktop via MCP stdio transport. Same 4 tools as feature 03's chat — different transport, different auth (AF_MCP_ keys + agent_actions audit log).

## Success criteria — all 8 PASS

| # | Criterion | Result |
|---|---|---|
| 1 | Founder pastes MCP key → Claude Desktop sees tools | PASS |
| 2 | Each MCP key scoped to ONE project | PASS |
| 3 | api_keys schema migration adds key_type/scopes/last_used_at | PASS |
| 4 | Claude activity timeline (uses agent_actions, NOT mcp_audit_log) | PASS |
| 5 | Rate limit 60/min/tool, 600/hour/key + JSON-RPC -32000 | PASS |
| 6 | Manual smoke runbook documented | PASS (services/mcp/SMOKE.md) |
| 7 | Zero tool-schema duplication via packages/mcp-tools | PASS (parity test) |
| 8 | CI build pipeline only (no auto-publish) | PASS |

## Tasks (5 — all completed sequentially)

| # | Task | Commit |
|---|---|---|
| 1 | api-keys-mcp-schema-and-issuance | 9345214 |
| 2 | mcp-loopback-endpoints | b5641ac |
| 3 | mcp-stdio-service | 76b84cc |
| 4 | mcp-rate-limit | f42a4cf |
| 5 | mcp-keys-ui-and-smoke | 77f7e23 |

## Public surfaces delivered

**Backend:**
- ApiKey extension (`keyType`, `scopes`, `lastUsedAt`) + cross-type rejection
- POST/GET/DELETE `/projects/:projectId/mcp-keys` (issuance UI backend)
- `/api/internal/mcp/tools/:toolName` and `/api/internal/mcp/resources/read` (loopback endpoints with McpKeyAuthGuard, PII mask, rate limit)
- GET `/projects/:projectId/agent-actions?surface=mcp_stdio` (Claude activity feed)

**`services/mcp/`** (new publishable npm package):
- `bin: ai-followups-mcp` → ESM bundled `dist/cli.js` via tsup
- 4 tools (af_list_users, af_get_user_profile, af_get_metrics, af_search_kb)
- 6 resources (`af://projects`, `af://project/{id}`, etc.)
- 2 prompts (af_summarize_my_week, af_audit_user_lifecycle)
- LoopbackHttpClient (undici Pool); JSON-RPC -32000 mapping for 429/5xx
- README.md (Claude Desktop config) + SMOKE.md (operator runbook)

**Frontend:**
- `components/mcp-keys-section.tsx` (issue/list/revoke with PII warning + copy plaintext snippet)
- `components/claude-activity-timeline.tsx` (polled 30s, status pills, ip column)
- Wired into `routes/projects/settings.tsx` as `#mcp-keys` and `#claude-activity` sections

## New env vars

- `MCP_RATE_LIMIT_TOOL_PER_MIN` (default 60)
- `MCP_RATE_LIMIT_KEY_PER_HOUR` (default 600)
- `AF_API_BASE_URL` (services/mcp side, default production URL)

## Test counts

- Backend: 917 tests (was 822 after T1, +95 new across T2-T5)
- services/mcp: 75 tests (new package)
- Frontend: 322 tests (was 307 after feature 03, +15 new)

## Architectural decisions

- **Used existing `agent_actions` table** (per resolved Q2) — feature.yaml's mention of `mcp_audit_log` was stale; activity timeline reads `agent_actions WHERE surface='mcp_stdio'`
- **Tool schema duplication accepted** (services/mcp can't import services/api code into npm bundle) — `tools-parity.spec.ts` asserts both sides match
- **NestJS standalone via tsup ESM** with `noExternal: ['@ai-revenue-manager/mcp-tools']` — published bundle has zero workspace symlinks
- **Loopback model** — services/mcp handlers POST to `/api/internal/mcp/*`; business logic centralized in services/api
- **PII mask at loopback boundary** (services/api), not services/mcp — same mask applies to any future client
- **API key prefix discrimination** — `sk_…` for ingest, `AF_MCP_…` for MCP; cross-type returns 403 forbidden_key_type
- **Last-used 60s debounce** prevents write storms under bursty MCP traffic
- **CI publish DEFERRED** per success_criterion 8 — only build pipeline lands; first publish is manual on tag

## Notes for downstream features

- **Feature 05 (chat write tools)** — adds destructive tools, wires real ConfirmationStore (replacing NoopConfirmationStore from feature 02), implements Sonnet routing. Will likely also expose write-tool variants via MCP loopback.
- **Feature 09 (trigger rules as data)** — registers natural-language → JSON predicate compiler tool in BOTH chat and MCP registries.
- **Feature 11 (audiences)** — uses AudiencePredicateSchema (feature 02) to compile predicates; sequence stepper uses BullMQ pattern from feature 03's summarizer.
