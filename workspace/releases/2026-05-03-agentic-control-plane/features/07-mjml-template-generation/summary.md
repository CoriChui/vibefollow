# Summary — Feature 07: mjml-template-generation

## Goal

4 hand-authored MJML skeletons + Claude-driven slot-fill produce 2–3 brand-aware Templates per project at first activation. Founder picks default in Settings → Templates tab. Existing email-renderer pipeline cuts over to compile from default Template behind `EMAIL_RENDERER_USE_TEMPLATES` flag. Backfill seeds defaults for legacy projects. Golden-snapshot tests prevent regression of compiled HTML.

## Tasks completed

1. `skeletons-and-compiler@51b8d4a` — `mjml ^4.18.0` dep + 4 skeletons (minimal/branded-card/editorial/plain) with mustache slots + Outlook DPI fix + MSO conditionals + dark-mode media; `MjmlCompilerService.compile`; `tokensFromBrandProfile`; 64 tests with 4 golden snapshots.
2. `pre-generation-service@da9e83a` — `TemplateGeneratorService.preGenerateForProject`, `SlotFillerService` (claude-haiku-4-5 forced tool-use, byte-stable system block, CostTracker $0.10 cap), `Template-Pregenerate` BullMQ queue + processor (concurrency:1, retry 3×), `TemplatesController` (GET list/preview, POST regenerate). `BrandCaptureProcessor` extended to enqueue on first BrandProfile commit. 90 tests across 7 suites.
3. `renderer-cutover-and-backfill@ab9c9d0` — `TemplateRendererService.compileDraft` (resolution: draft.templateId → project.default → null fallback); `TemplatesService.setDefault` (transactional demote-then-promote + AgentAction); `TemplateBackfillService.backfillAllDefaults` (synth BrandProfile + plain Template, idempotent, dry-run); `backfill:default-templates` CLI; `EmailRendererService` gains optional `compiledHtml/compiledText`; `SendOrchestrator` calls `compileDraft` before any DB tx (FAIL-CLOSED); `EMAIL_RENDERER_USE_TEMPLATES` flag (default false). 33 new tests; existing send-orchestrator + email-renderer tests pass unchanged.
4. `settings-tab-template-picker@a3ba1c6` — `apps/web/src/lib/api/templates.ts` helpers; `TemplatePreviewIframe` (sandbox=allow-same-origin only, no allow-scripts); `RegenerateTemplatesButton` (5s polling); `TemplatesGrid` (loading/error/empty/grid states with Default badge + Set-as-default); wired into `settings.tsx` between Brand Profile and MCP keys. POST `/templates/:id/default` controller route added. 11 web component tests.
5. `ci-snapshot-guard-and-docs@5117691` — `test:ci` script with `--ci --no-update-snapshot` in `services/api/package.json`; `test:ci` task in `turbo.json` pipeline; `services/api/src/modules/templates/CLAUDE.md` (module docs, skeleton authoring rules, snapshot maintenance, FAIL-CLOSED invariant, vibe→skeleton table, cost cap, AgentAction emission, rollout sequence); `services/api/CLAUDE.md` "Templates pipeline" section; `EmailRendererService` header comment.

## Success criteria results

All 8 success criteria + 3 business rules pass (see `verification.md`).

## Pipeline metrics

- **Files changed:** ~62 across the feature branch.
- **Lines added:** ~8,000 (largest contribution: Task 1 with the 4 mjml files + 3,500-line snapshot file; Task 3's renderer cutover + backfill).
- **Tests:** 101 templates + 43 email-sending + 11 web component = **155 tests**, all green.
- **No regression** on any pre-existing test path.
- **One Prisma migration** — task 1 added no schema changes; task 3 also no schema changes; the BrandProfile multi-version migration from feature 06 is the only pending DB migration. Task 2 + task 3 use the existing Template/TemplateVersion shape from feature 01.
- **mjml dep** added: `^4.18.0` (~10 MB to image; ~8 MB node_modules).
- **Phase 4 hook gate** fired turbo lint + turbo check-types via `git commit --amend` — all 8 packages green.

## Notable decisions

- **mjml 4.x over 5.x.** mjml 5.1.0 has a different API; `@types/mjml` targets 5.x and is incompatible with 4.x. Added a minimal ambient declaration at `services/api/src/types/mjml.d.ts` covering only the call sites used.
- **Rendered iframe sandbox** = `allow-same-origin` only, no `allow-scripts`. Defence-in-depth even though MJML output has no scripts.
- **Feature flag rollout sequence.** Production ships with `EMAIL_RENDERER_USE_TEMPLATES=false`. Operator must (1) deploy, (2) `pnpm backfill:default-templates --dry-run`, (3) backfill without `--dry-run`, (4) verify all active projects have a Template, (5) flip flag to true, (6) restart API. Documented in `services/api/src/modules/templates/CLAUDE.md`.
- **No raw HTML on `TemplateVersion.snapshot`.** Snapshot stores `{ mjml, designTokens, slots, subjectSamples }` — compile-to-HTML is computed at request time. Enforces business_rule 1.
- **Plain skeleton** has no `<img>` tags — most resilient as the backfill default.
- **One AgentAction per Template** on creation (`af_pregenerate_templates`), backfill (`af_backfill_default_template`), or default change (`af_set_default_template`).
- **Anthropic cost-stable system block** — no `Date.now()` / random IDs in cacheable text.

## Pre-existing issues, not addressed

- Same as feature 06: pre-existing test failures in `claude-extraction.client.spec.ts` and `homepage-pricing.fetcher.spec.ts` (missing `CONFIRMATION_HMAC_SECRET` in their test setup) are not caused by this feature.
- `templates.controller.spec.ts` requires Redis to be running for full pass; the spec mocks BullMQ Worker (per task 2 notes) so unit-test runs are clean. Integration in CI environments without Redis would need updated mocking.

## Migration order reminder

When deploying to a fresh environment that has not yet applied feature 06's `BrandProfile` versioning migration:
1. Apply the migration: `pnpm --filter ./services/api prisma migrate deploy`.
2. Run feature 06's BrandProfile backfill: `pnpm --filter ./services/api backfill:brand-profiles`.
3. Run feature 07's default-Template backfill: `pnpm --filter ./services/api backfill:default-templates --dry-run` then without dry-run.
4. Set `EMAIL_RENDERER_USE_TEMPLATES=true` and restart.
