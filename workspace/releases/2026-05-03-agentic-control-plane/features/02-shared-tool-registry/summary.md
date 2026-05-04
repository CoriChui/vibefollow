# Summary — Feature 02: shared-tool-registry

**Status:** completed — 2026-05-04
**Release:** 2026-05-03-agentic-control-plane
**Branch:** feature/02-shared-tool-registry (merged into main, removed)

## Goal

Build `packages/mcp-tools` — a new workspace package that holds tool, resource, and prompt definitions exactly once. Two executors consume the registry: the in-app chatbot (services/api/chat, feature 03) and the MCP server (services/mcp, feature 04). No actual tools added — just the framework.

## Success criteria — all 6 PASS

| # | Criterion | Result |
|---|---|---|
| 1 | New `packages/mcp-tools/` workspace package compiles + exports | PASS |
| 2 | ToolRegistry enforces uniqueness + Zod validation at registration | PASS |
| 3 | `af://` URI parser supports `{paramName}` route extraction | PASS |
| 4 | Confirmation contract documented (interface only, Redis impl deferred to feature 05) | PASS |
| 5 | Unit tests cover registry + URI parsing edge cases | PASS — 50 tests across 5 spec files |
| 6 | No tools registered in this feature | PASS — verified via grep |

## Business rules — both enforced

- **Tool name `af_` prefix** — `registry.ts` `VALID_TOOL_NAME = /^af_[a-z0-9_]+$/` regex enforced in `register()`
- **Resource URI `af://` scheme** — `resource-registry.ts` `parseAfUri()` rejects all other schemes

## Tasks (5 — all completed, serial execution)

| # | Task | Commit | Description |
|---|---|---|---|
| 1 | `scaffold-package` | 0dd726a | package.json + tsconfig + jest + types.ts + index.ts barrel + CLAUDE.md |
| 2 | `tool-registry` | b8dd5c4 | ToolRegistry + defineTool + errors.ts (created) + 17 tests |
| 3 | `resource-registry` | 1393688 | ResourceRegistry + parseAfUri + matchTemplate + 14 tests |
| 4 | `prompt-registry` | c1817c8 | PromptRegistry with required-arg validation + 7 tests |
| 5 | `confirmation-contract` | c139e78 | ConfirmationStore interface + NoopConfirmationStore + 6 tests |

## Public API delivered

- **`ToolRegistry`** — register/get/list/execute. Rejects duplicate names, names without `af_` prefix, missing/invalid Zod schemas.
- **`defineTool<S, O>`** — type-safe builder; `I` inferred from `spec.inputSchema`.
- **`ToolHandlerCtx`** — projectId, founderId, executorKind ('mcp' | 'in-process'), apiClient?, services?, idempotencyKey?
- **`ToolDefinitionSpec<I, O>`** — name, description, inputSchema, destructive, confirmationRequired, scopes, idempotencyRequired?, handler.
- **`ResourceRegistry`** + **`parseAfUri`** + **`matchTemplate`** — `af://` scheme + route-style param extraction with URI decoding.
- **`PromptRegistry`** — register/get/list/render with required-arg validation throwing `MissingPromptArgError`.
- **`ConfirmationStore`** interface + **`NoopConfirmationStore`** (throws-on-call placeholder) + branded **`ConfirmationToken`** + **`PendingAction`** shape.
- 9 typed errors with stable `code` field: `RegistryError` base + `Duplicate{Tool,Resource,Prompt}Error`, `Unknown{Tool,Prompt}Error`, `InvalidTool{Name,Schema}Error`, `InvalidResourceUriError`, `MissingPromptArgError`.

## Architectural decisions baked in

- **ESM-only** with explicit `.js` import suffixes — matches `packages/shared`
- **Single shared registry, two executors** — defined once here; consumed by `services/api/chat` (feature 03) + `services/mcp` (feature 04)
- **`tsconfig.build.json` separate from `tsconfig.json`** — build excludes tests; test-aware tsconfig keeps ESLint type-checked rules happy
- **Branded `ConfirmationToken`** prevents plain-string assignment without explicit cast
- **Symbol-gated `unregister()`** — test-only path
- **Redis-backed `ConfirmationStore`** deferred to feature 05; full implementation contract documented in JSDoc (60s TTL, single-use, HMAC-signed `<random>.<hmac>` format, atomic `GETDEL`-based consume, concurrency-safe)

## Files changed (20)

- `packages/mcp-tools/{package.json, tsconfig.json, tsconfig.build.json, jest.config.cjs, jest.setup.cjs, CLAUDE.md}`
- `packages/mcp-tools/src/{types, registry, define-tool, errors, resource-registry, prompt-registry, confirmation, index}.ts`
- `packages/mcp-tools/src/__tests__/{registry, define-tool, resource-registry, prompt-registry, confirmation}.spec.ts`
- `pnpm-lock.yaml`

## Notes for downstream features

- Features 03/04 will register read tools using `defineTool({ ..., destructive: false, confirmationRequired: false })`.
- Feature 05 will register write tools using `defineTool({ ..., destructive: true, confirmationRequired: true })` and provide a real `ConfirmationStore` impl (replacing `NoopConfirmationStore`).
- Feature 04 (MCP server) will need an adapter from `PromptMessage`/`ResourceContents` to the MCP wire format if it differs (e.g., block-form vs flat string). Documented in plan risks.
- Feature 11 (audiences) will need an `AudiencePredicateSchema` compiler; feature 02 ships only the SHAPE Zod schema.
