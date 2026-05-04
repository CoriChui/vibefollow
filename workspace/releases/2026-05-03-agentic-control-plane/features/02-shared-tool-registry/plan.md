# Plan — Feature 02: shared-tool-registry

Generated: 2026-05-04 by YOLO plan agent (opus). Source-of-truth structured YAML at the end.

## Strategy

New workspace package `packages/mcp-tools/` — pure framework code, no DB, no NestJS, no actual tool implementations (intent_qa Q2). Five tasks fan out from a scaffolding root, but **execution should be serial** because tasks 2-5 all append to `src/index.ts` and tasks 2-4 share `src/errors.ts`.

| # | Task | Creates | Depends on |
|---|---|---|---|
| 1 | `scaffold-package` | package.json, tsconfig, jest configs, src/types.ts, src/index.ts (initial barrel), CLAUDE.md | — |
| 2 | `tool-registry` | registry.ts, define-tool.ts, errors.ts (created), tests | 1 |
| 3 | `resource-registry` | resource-registry.ts, errors.ts (append), tests | 1 (run sequentially after 2) |
| 4 | `prompt-registry` | prompt-registry.ts, errors.ts (append), tests | 1 (run sequentially after 3) |
| 5 | `confirmation-contract` | confirmation.ts (interface only) + NoopConfirmationStore, tests | 1 |

**Execution order: 1 → 2 → 3 → 4 → 5 (serial).** Plan agent flagged the file-conflict risk on `errors.ts` and `index.ts` — serial execution eliminates the clobber risk at the cost of ~15-25 min wall-clock vs ~10 min parallel.

## Public API surfaces (deliverables)

- **`ToolRegistry`** — register/get/list/execute. Rejects duplicate names, names without `af_` prefix (business_rule 1), missing/invalid Zod schemas.
- **`defineTool<I, O>`** — type-safe builder for tool specs.
- **`ToolHandlerCtx`** — per-call context: projectId, founderId, executorKind ('mcp' | 'in-process'), apiClient?, services?, idempotencyKey?
- **`ToolDefinitionSpec<I, O>`** — name, description, inputSchema (Zod), destructive, confirmationRequired, scopes, idempotencyRequired?, handler.
- **`ResourceRegistry`** + **`parseAfUri`** + **`matchTemplate`** — `af://` URI scheme (business_rule 2); route-style `{paramName}` extraction.
- **`PromptRegistry`** — register/get/list/render with required-arg validation.
- **`ConfirmationStore`** interface (Redis-backed impl in feature 05) + `NoopConfirmationStore` (throws-on-call placeholder).
- **`ConfirmationToken`** branded string type; **`PendingAction`** shape.
- **Typed errors:** `DuplicateToolError`, `InvalidToolNameError`, `InvalidToolSchemaError`, `UnknownToolError`, `DuplicateResourceError`, `InvalidResourceUriError`, `DuplicatePromptError`, `UnknownPromptError`, `MissingPromptArgError`. Each carries a `code` field for executor-side switching.

## Coverage

All 6 success criteria + both business rules covered. Every gap relevant to feature 02 maps to a task. `intent_qa` Q1 (standalone package) cited in `assumptions[]`; Q2 (no tool implementations) cited as the rationale for success criterion 6.

## Risks (excerpt — full list in YAML)

- File-conflict on `errors.ts` (created by task 2, appended by tasks 3+4) and `index.ts` (appended by tasks 2-5) — mitigated by serial execution.
- Type-level test for `defineTool` inference (task 2) needs `expect-type` or `tsd` (not in monorepo) — mitigation: use a `satisfies` runtime assertion.
- Brand-type test for `ConfirmationToken` (task 5) uses `@ts-expect-error` — may need `eslint-disable-next-line` if strict rules apply.
- MCP wire-format compatibility for `PromptMessage`/`ResourceContents` shapes — feature 04 may need an adapter; documented for the feature 04 plan.

## Verification commands

- Lint: `pnpm lint`, `pnpm check-types`
- Tests: `pnpm --filter ./packages/mcp-tools test`
- Plus: `pnpm --filter @ai-revenue-manager/mcp-tools build` to confirm dist emits

---

```yaml
# plan output
tasks:
  - id: scaffold-package
    title: "Scaffold packages/mcp-tools workspace package + shared types"
    description: |
      Create the new packages/mcp-tools/ workspace package — the root for all
      subsequent tasks. Establishes the package boundary so the
      `pnpm --filter @ai-revenue-manager/mcp-tools test` command becomes invokable.

      Files:
      - packages/mcp-tools/package.json — name @ai-revenue-manager/mcp-tools, private,
        scripts (build, test, lint, check-types) mirroring packages/shared.
        Dependencies: zod ^3.23.0. DevDependencies: @types/jest, @types/node, jest,
        ts-jest, typescript ~5.7.3 — versions mirror packages/shared.
      - packages/mcp-tools/tsconfig.json — extends ../../tsconfig.base.json, outDir
        dist, rootDir src, declaration: true, isolatedModules: true.
      - packages/mcp-tools/jest.config.cjs — copies packages/shared's pattern
        (preset ts-jest, node env, .js→.ts moduleNameMapper for ESM imports).
      - packages/mcp-tools/jest.setup.cjs — sets TZ=UTC.
      - packages/mcp-tools/src/types.ts — SHARED type module: ToolHandlerCtx,
        ToolDefinitionSpec<I,O>, ToolDefinition<I,O>. Re-exports ZodTypeAny.
      - packages/mcp-tools/src/index.ts — initial barrel exporting only ./types.js.
      - packages/mcp-tools/CLAUDE.md — package summary: purpose, public surfaces,
        af_/af:// invariants, no-tools-here rule.

      Verify package discovery via existing pnpm-workspace.yaml packages/* glob.

      No test_spec — pure scaffolding.
    files:
      - packages/mcp-tools/package.json
      - packages/mcp-tools/tsconfig.json
      - packages/mcp-tools/jest.config.cjs
      - packages/mcp-tools/jest.setup.cjs
      - packages/mcp-tools/src/types.ts
      - packages/mcp-tools/src/index.ts
      - packages/mcp-tools/CLAUDE.md
    depends_on: []
    verification: |
      - pnpm install at repo root resolves the new package.
      - pnpm list -r --depth -1 shows @ai-revenue-manager/mcp-tools.
      - pnpm --filter @ai-revenue-manager/mcp-tools build produces dist/types.{js,d.ts}.
      - pnpm --filter @ai-revenue-manager/mcp-tools check-types passes.
      - pnpm --filter @ai-revenue-manager/mcp-tools test runs (passWithNoTests OK).
      - pnpm lint passes from repo root.

  - id: tool-registry
    title: "ToolRegistry class + defineTool helper + unit tests"
    description: |
      Implement the in-memory tool registry (chat + MCP single source of truth).

      Files:
      - packages/mcp-tools/src/registry.ts — ToolRegistry class:
        - Private Map<string, ToolDefinition> storage.
        - register(tool): rejects (a) duplicate name (DuplicateToolError);
          (b) name not matching ^af_[a-z0-9_]+$ (InvalidToolNameError — business_rule 1);
          (c) missing/non-Zod inputSchema (InvalidToolSchemaError, ducktype on _def).
        - get(name) — Map.get.
        - list() — frozen array snapshot.
        - execute<I,O>(name, args, ctx) — UnknownToolError if missing; Zod-parse args
          (ZodError propagates); call handler.
        - unregister(name, key: typeof __TEST_ONLY__) — gated test-only.
      - packages/mcp-tools/src/define-tool.ts — defineTool<I,O>(spec) — type-safe
        identity returning spec; `I` inferred from spec.inputSchema.
      - packages/mcp-tools/src/errors.ts — DuplicateToolError, InvalidToolNameError,
        InvalidToolSchemaError, UnknownToolError. Each extends Error with code.
      - Append exports for ./registry.js, ./define-tool.js, ./errors.js to src/index.ts.

      Tests in src/__tests__/registry.spec.ts (9+ assertions):
        - register happy path (get + list reflect).
        - register duplicate rejection.
        - register missing af_ prefix: 'list_users', 'AF_list_users', 'af-list-users',
          'af_', '' all rejected.
        - register missing/invalid inputSchema rejection.
        - execute with parsed args + provided ctx.
        - execute ZodError on invalid args (handler not called — spy).
        - execute UnknownToolError.
        - list frozen snapshot.
        - unregister symbol gate.

      Tests in src/__tests__/define-tool.spec.ts (2+ assertions):
        - defineTool returns spec unchanged (===).
        - Type inference: handler args inferred from inputSchema (use `satisfies`
          rather than expect-type to avoid new dep).
    files:
      - packages/mcp-tools/src/registry.ts
      - packages/mcp-tools/src/define-tool.ts
      - packages/mcp-tools/src/errors.ts
      - packages/mcp-tools/src/index.ts
      - packages/mcp-tools/src/__tests__/registry.spec.ts
      - packages/mcp-tools/src/__tests__/define-tool.spec.ts
    depends_on:
      - scaffold-package
    verification: |
      - pnpm --filter @ai-revenue-manager/mcp-tools build succeeds.
      - pnpm --filter @ai-revenue-manager/mcp-tools check-types passes.
      - pnpm --filter @ai-revenue-manager/mcp-tools test green.
      - ToolRegistry visible in dist/index.d.ts.
      - pnpm lint passes.
    test_spec: |
      - registry.spec.ts: 9+ assertions covering register happy path, duplicate rejection,
        af_ prefix rejection (5 invalid name cases), Zod schema validation rejection,
        execute happy path, execute ZodError (handler spied), UnknownToolError,
        list frozen, unregister symbol gate.
      - define-tool.spec.ts: 2+ assertions — identity return, type-inference for handler args.
    constraints:
      - "Tool names use snake_case prefix `af_`. Names without the prefix are rejected at registration time."
    intake_ref: "feature-02 success_criteria 1, 2"

  - id: resource-registry
    title: "ResourceRegistry + af:// URI parser + tests"
    description: |
      MCP resource registry — read-only af:// URIs that chat + Claude Desktop list/read.

      Files:
      - packages/mcp-tools/src/resource-registry.ts:
        - parseAfUri(uri) — throws InvalidResourceUriError if not af://; splits path
          on / preserving raw segments.
        - matchTemplate(pattern, uri) — {paramName} placeholders; URI-decodes values;
          returns Record<string,string> or null on mismatch (length OR literal).
        - ResourceTemplate type + ResourceContents type (matches MCP wire format).
        - ResourceRegistry class — register (rejects duplicate uriPattern, requires
          af://), match (first hit), list (frozen).
      - APPEND DuplicateResourceError + InvalidResourceUriError to src/errors.ts.
      - APPEND ./resource-registry.js export to src/index.ts.

      Tests in src/__tests__/resource-registry.spec.ts (10+ assertions):
        - parseAfUri af://project/abc-123/users → segments [project, abc-123, users].
        - parseAfUri rejects https://, mcp://, '', 'af:/missing-slash/x'.
        - matchTemplate single-param extraction.
        - matchTemplate null on length mismatch.
        - matchTemplate null on literal mismatch.
        - matchTemplate multi-param.
        - matchTemplate URI-decodes (%20 → space).
        - register duplicate rejection.
        - register non-af:// rejection.
        - match first-hit + list frozen.
    files:
      - packages/mcp-tools/src/resource-registry.ts
      - packages/mcp-tools/src/errors.ts
      - packages/mcp-tools/src/index.ts
      - packages/mcp-tools/src/__tests__/resource-registry.spec.ts
    depends_on:
      - scaffold-package
      - tool-registry
    verification: |
      - pnpm --filter @ai-revenue-manager/mcp-tools test green.
      - pnpm --filter @ai-revenue-manager/mcp-tools check-types passes.
      - parseAfUri, matchTemplate, ResourceRegistry, ResourceTemplate exported.
      - pnpm lint passes.
    test_spec: |
      - resource-registry.spec.ts: 10+ assertions — parseAfUri happy + 4 errors,
        matchTemplate single + multi + 2 null cases + URI decode, registry duplicate
        + non-af rejection, match first-hit, list frozen.
    constraints:
      - "Resource URIs use scheme `af://` exclusively. Other schemes throw at parse time."
    intake_ref: "feature-02 success_criteria 3"

  - id: prompt-registry
    title: "PromptRegistry + parameterized template render + tests"
    description: |
      Named, parameterized prompt templates exposed as MCP prompts/list + prompts/get.

      Files:
      - packages/mcp-tools/src/prompt-registry.ts:
        - PromptArgument {name, description, required}.
        - PromptMessage {role: user|assistant, content: string} (MCP wire shape).
        - PromptDefinition {name, description, arguments, render: (args) => readonly PromptMessage[]}.
        - PromptRegistry class — register (rejects duplicate name + empty name),
          get, list (frozen), render (UnknownPromptError, MissingPromptArgError
          listing missing names; calls user-provided render fn).
      - APPEND DuplicatePromptError + UnknownPromptError + MissingPromptArgError to src/errors.ts.
      - APPEND ./prompt-registry.js export to src/index.ts.

      Tests in src/__tests__/prompt-registry.spec.ts (7+ assertions):
        - register happy path.
        - register duplicate rejection.
        - render interpolates via user fn.
        - render UnknownPromptError.
        - render MissingPromptArgError names the missing arg.
        - render does NOT validate optional args.
        - list frozen.

      No af_ prefix on prompts — only tools have it (business_rule 1).
    files:
      - packages/mcp-tools/src/prompt-registry.ts
      - packages/mcp-tools/src/errors.ts
      - packages/mcp-tools/src/index.ts
      - packages/mcp-tools/src/__tests__/prompt-registry.spec.ts
    depends_on:
      - scaffold-package
      - resource-registry
    verification: |
      - pnpm --filter @ai-revenue-manager/mcp-tools test green.
      - pnpm --filter @ai-revenue-manager/mcp-tools check-types passes.
      - PromptRegistry, PromptDefinition, PromptMessage, PromptArgument exported.
      - pnpm lint passes.
    test_spec: |
      - prompt-registry.spec.ts: 7+ assertions — register happy, duplicate rejection,
        render interpolation, UnknownPromptError, MissingPromptArgError names missing,
        optional-arg pass, list frozen.
    intake_ref: "feature-02 goal §prompt registry"

  - id: confirmation-contract
    title: "Confirmation interface (no implementation) + compile-check tests"
    description: |
      Confirmation-token contract for destructive tools (impl in feature 05).

      Files:
      - packages/mcp-tools/src/confirmation.ts — INTERFACE ONLY:
        - ConfirmationToken — branded string nominal type.
        - PendingAction {toolName, args, founderId, projectId, createdAt, expiresAt}.
        - ConfirmationStore interface: create(action) → token; consume(token) →
          PendingAction|null (single-use, deletes); revoke(token) → void.
        - JSDoc on every member: 60s TTL default, single-use, HMAC-signed
          (`<random>.<hmac>` format; consume MUST verify HMAC before delete to
          prevent guess-and-delete), Redis-backed via REDIS_CLIENT injection
          (reuses services/api/src/common/redis/), atomic delete-and-return safe.
        - NoopConfirmationStore class — throws "ConfirmationStore not implemented
          in this build" on every method (compile-time placeholder for features 03/04
          to import before feature 05 lands real impl; THROWS, not silent).
      - APPEND ./confirmation.js export to src/index.ts.

      Tests in src/__tests__/confirmation.spec.ts (5+ assertions):
        - Interface implementability: object literal type-checks as ConfirmationStore.
        - Brand-check: plain string NOT assignable to ConfirmationToken without cast
          (use @ts-expect-error; lint-disable if needed).
        - NoopConfirmationStore.create rejects with documented message.
        - NoopConfirmationStore.consume rejects.
        - NoopConfirmationStore.revoke rejects.
        - PendingAction shape keys via Object.keys.
    files:
      - packages/mcp-tools/src/confirmation.ts
      - packages/mcp-tools/src/index.ts
      - packages/mcp-tools/src/__tests__/confirmation.spec.ts
    depends_on:
      - scaffold-package
      - prompt-registry
    verification: |
      - pnpm --filter @ai-revenue-manager/mcp-tools test green.
      - pnpm --filter @ai-revenue-manager/mcp-tools check-types passes (incl. @ts-expect-error).
      - ConfirmationStore, ConfirmationToken, PendingAction, NoopConfirmationStore exported.
      - pnpm lint passes.
    test_spec: |
      - confirmation.spec.ts: 5+ assertions — interface implementability, brand-type
        rejection of plain string, Noop create/consume/revoke each reject with documented
        message, PendingAction shape keys.
    intake_ref: "feature-02 success_criteria 4"

execution_order:
  - scaffold-package
  - tool-registry
  - resource-registry
  - prompt-registry
  - confirmation-contract

risks:
  - "File-conflict: 4 tasks append to src/index.ts; tasks 2-4 share src/errors.ts. Serialized execution (1→2→3→4→5) eliminates the clobber risk."
  - "Type-level test for defineTool inference (task-2) needs expect-type or tsd — neither in monorepo. Mitigation: runtime `satisfies` assertion."
  - "Brand-type test for ConfirmationToken (task-5) relies on @ts-expect-error. If lint config has @typescript-eslint/ban-ts-comment strict, may need eslint-disable-next-line."
  - "No CLAUDE.md cascade for downstream features — task-1's CLAUDE.md covers API surface but features 03/04/05 must read it before importing."
  - "MCP spec compatibility: PromptMessage and ResourceContents shapes mirror MCP wire format but no validation against @modelcontextprotocol/sdk happens here. If MCP spec uses block-form content, feature 04 may need an adapter."

assumptions:
  - "Standalone workspace package per intent_qa Q1 — services/mcp can't import services/api without NestJS lifecycle."
  - "No tool implementations per intent_qa Q2 — features 03/04/05 commit their own tools."
  - "ESM-only with explicit .js extensions on imports — mirrors packages/shared exactly."
  - "pnpm-workspace.yaml already globs packages/* — no edit needed."
  - "Linting governed by root eslint.config.mjs."
  - "Jest via ts-jest preset with .js→.ts moduleNameMapper for ESM."
  - "idempotencyRequired field on ToolDefinitionSpec leaves the seam open for feature 04/05."
  - "No DB access, no Prisma, no NestJS imports anywhere in this package."
  - "ChatBudget/AgentAction/ChatSession entities live in feature 01; feature 02's PendingAction is in-memory only."

coverage:
  - requirement_id: "feature-02-success-1"
    text: "New packages/mcp-tools/ workspace package compiles, exports ToolRegistry + defineTool + types."
    covered_by: [scaffold-package, tool-registry]
  - requirement_id: "feature-02-success-2"
    text: "ToolRegistry enforces uniqueness + Zod validation at registration time."
    covered_by: [tool-registry]
  - requirement_id: "feature-02-success-3"
    text: "Resource URI parser supports af://project/{id}/path patterns."
    covered_by: [resource-registry]
  - requirement_id: "feature-02-success-4"
    text: "Confirmation-token contract documented (interface only)."
    covered_by: [confirmation-contract]
  - requirement_id: "feature-02-success-5"
    text: "Unit tests cover registry + URI parsing edge cases."
    covered_by: [tool-registry, resource-registry, prompt-registry, confirmation-contract]
  - requirement_id: "feature-02-success-6"
    text: "No tools registered in this feature."
    covered_by: [scaffold-package, tool-registry, resource-registry, prompt-registry, confirmation-contract]
  - requirement_id: "business-rule-1-af-prefix"
    text: "Tool names use snake_case prefix `af_`."
    covered_by: [tool-registry]
  - requirement_id: "business-rule-2-af-uri"
    text: "Resource URIs use scheme `af://` exclusively."
    covered_by: [resource-registry]

lint_commands:
  - pnpm lint
  - pnpm check-types

test_commands:
  - pnpm --filter ./packages/mcp-tools test

test_coverage_pct: 1.0
```
