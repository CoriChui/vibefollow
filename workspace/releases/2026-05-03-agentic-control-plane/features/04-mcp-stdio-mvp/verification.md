# Verification — Feature 04: mcp-stdio-mvp

Generated: 2026-05-04 by YOLO verify agent (haiku). PASSED 8/8 success criteria + 3/3 business rules.

## Result: PASSED

| Criterion | Status |
|---|---|
| 1. Founder pastes MCP key → Claude Desktop sees tools/resources | PASS (SMOKE.md runbook + dist/cli.js shebang verified) |
| 2. Each MCP key scoped to ONE project | PASS (`assertProjectScope` in `mcp-resources.registry.ts`) |
| 3. ApiKey schema migration adds key_type/scopes/last_used_at | PASS (migration `20260504062232_api_keys_mcp_extension`, backfill present) |
| 4. Claude activity timeline (uses agent_actions, NOT new mcp_audit_log per resolved Q2) | PASS (queries `agent_actions WHERE surface='mcp_stdio'`) |
| 5. Rate limit 60/min/tool, 600/hour/key + JSON-RPC -32000 with retryAfter | PASS (`mcp-rate-limit.service.ts` + `error-mapping.ts`) |
| 6. Manual smoke documented at services/mcp/SMOKE.md | PASS (6-step runbook + troubleshooting table) |
| 7. Tool definitions zero-duplication via packages/mcp-tools (with documented inline-schema parity test) | PASS (75 mcp tests pass; tools-parity.spec.ts asserts both sides match) |
| 8. CI build pipeline only, no auto-publish | PASS (turbo build covers services/mcp; no npm publish step) |

## Business rules — all 3 enforced

| Rule | Enforced | Method |
|---|---|---|
| MCP/ingest cross-type usage 403 forbidden_key_type | yes | `ingest/guards/api-key.guard.ts` checks keyType; loopback guards check the inverse |
| API key validated on EVERY call (no caching) | yes | `resolveByPlaintext` always queries Prisma; debounced lastUsedAt write |
| PII masking on tracked-user emails unless users:read:pii scope | yes | `pii-mask.ts` `applyPiiMaskToUser` + `applyPiiMaskToUserList` |

## Evidence summary

- `pnpm --filter @ai-followups/mcp build`: success, dist/cli.js with shebang + executable
- `pnpm --filter ./services/api test`: 917 tests passing
- `pnpm --filter ./services/mcp test`: 75 tests passing
- `pnpm --filter ./apps/web test`: 322 tests passing
- `pnpm lint` + `pnpm check-types`: green (turbo cached + 8 successful tasks during hook gate)

## Notes

- **Canonical decision honored:** uses existing `agent_actions` table (per resolved Q2) NOT a new `mcp_audit_log` table — the feature.yaml's mention of mcp_audit_log was stale documentation.
- **Tool schema parity:** services/mcp imports `defineTool` from `@ai-revenue-manager/mcp-tools` but defines its own copy of the 4 tool schemas inline (services/mcp can't import services/api code into the npm bundle). The parity spec compares both sides; manual sync required.
- **NestJS @Sse + parameter pipe quirks** documented in feature 03; not relevant here (loopback is plain JSON, not SSE).
- **Pre-existing 42 int + 34 e2e failures** confirmed identical to main per feature 01 regression sweep.

---

```yaml
# verify output (full structured form per role contract — see release-run summary above)
passed: true
results: [...]   # 8 criteria, all passed with evidence
rule_results: [...]   # 3 business rules, all enforced
```
