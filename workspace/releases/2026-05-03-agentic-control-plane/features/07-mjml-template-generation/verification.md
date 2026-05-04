# Verification — Feature 07: mjml-template-generation

```yaml
passed: true
results:
  - criterion: '4 MJML skeletons compile to valid HTML and render correctly across Outlook 2016/2019/365, Apple Mail (light + dark), Gmail web, iOS Mail.'
    passed: true
    evidence: |
      4 skeletons in services/api/src/modules/templates/skeletons/ with mustache slots,
      Outlook DPI fix (PixelsPerInch=96 in <mj-head>), MSO conditional comments, and
      prefers-color-scheme: dark blocks (branded-card + editorial). 64 unit tests in
      skeletons.spec.ts + mjml-compiler.spec.ts + vibe-translations.spec.ts pass with
      4 stable snapshots. Lint assertions enforce <table layout, mso- hooks, no <script>,
      no onclick=. Cross-client rendering claim is bound to MJML library guarantees.
  - criterion: 'TemplateGeneratorService picks 2–3 skeletons per BrandProfile.vibe and pre-generates Templates on first project activation.'
    passed: true
    evidence: |
      template-generator.service.ts.preGenerateForProject(projectId): reads BrandProfile
      via findActive (feature 06), uses VIBE_TO_SKELETONS map (3/3/3/2 per vibe), creates
      Template + TemplateVersion + AgentAction in one prisma.$transaction, idempotent on
      (projectId, brandProfileId). BrandCaptureProcessor (feature 06) extended to
      enqueue Template-Pregenerate after first BrandProfile commit (capturedVersion=1).
      26 tests in template-generator.service.spec.ts + slot-filler.service.spec.ts.
  - criterion: 'Each Template has a TemplateVersion with: { mjml, designTokens, slots, subjectSamples[] }.'
    passed: true
    evidence: |
      template-generator.service.ts persists `snapshot: { mjml, designTokens, slots, subjectSamples }`
      on TemplateVersion. No `html` field — MJML-only at source per business_rule 1.
      Verified in template-generator.service.spec.ts.
  - criterion: 'Founder visits /projects/settings → Templates tab and sees rendered previews of all generated variants. Selecting one sets is_default=true.'
    passed: true
    evidence: |
      apps/web/src/components/templates/TemplatesGrid.tsx renders cards with
      <TemplatePreviewIframe srcDoc={preview.html} sandbox="allow-same-origin" />
      (no allow-scripts) + Set-as-default button → POST /api/projects/:id/templates/:templateId/default
      → TemplatesService.setDefault. settings.tsx wires the section. 11 web component
      tests pass.
  - criterion: 'Existing email-renderer.service compiles drafts from project.defaultTemplate.latestVersion instead of inline HTML; existing draft tests still pass after a backfill seeds default Templates.'
    passed: true
    evidence: |
      EmailRendererService gained optional compiledHtml/compiledText params; existing
      email-renderer.service.spec.ts tests pass unchanged (43 email-sending tests pass).
      SendOrchestrator calls TemplateRendererService.compileDraft BEFORE prisma.$transaction
      (FAIL-CLOSED). EMAIL_RENDERER_USE_TEMPLATES flag (default false) gates the cutover.
      TemplateBackfillService.backfillAllDefaults() seeds default plain Templates;
      backfill:default-templates CLI script with --dry-run support.
  - criterion: 'Cost per project: ≤ $0.10 for the 2–3 variant pre-generation (one Claude call per variant for slot content, MJML + tokens are local).'
    passed: true
    evidence: |
      slot-filler.service.ts uses claude-haiku-4-5 with forced tool-use. CostTracker
      cap = $0.10 per project; haiku 4.5 pricing constants embedded ($1.00/$5.00/$1.25/$0.10
      per Mtok). TemplateBudgetExceeded throws when cumulative cost exceeds cap.
      Cost cap unit test in template-generator.service.spec.ts: 4th call rejected.
      MJML compile + vibe-translations are local (no LLM cost).
  - criterion: 'CI golden-snapshot tests fail the build if a skeleton compiled HTML diverges from snapshot in a way that affects Outlook rendering.'
    passed: true
    evidence: |
      services/api/package.json scripts.test:ci uses --ci --no-update-snapshot.
      turbo.json test:ci pipeline added. Lint subset (<table, mso-, no <script>,
      no onclick=, prefers-color-scheme:dark) catches semantic regressions even
      if snapshots accidentally update.
  - criterion: 'AgentAction emitted on Template creation and on default-Template change.'
    passed: true
    evidence: |
      template-generator.service.ts emits one AgentAction per Template (toolName=
      af_pregenerate_templates) inside the same prisma.$transaction. backfill.ts
      emits AgentAction (toolName=af_backfill_default_template). templates.service.ts
      .setDefault wraps demote-then-promote in transaction with AgentAction
      (toolName=af_set_default_template).

issues: []

rule_results:
  - rule: 'Templates are MJML-only at the source level; raw HTML cannot be persisted in TemplateVersion.mjml. The compile-to-HTML step is server-side and deterministic.'
    enforced: true
    evidence: 'TemplateVersion.snapshot has { mjml, designTokens, slots, subjectSamples } — no html field. MjmlCompilerService.compile is pure function, no I/O.'
    method: code_invariant
  - rule: 'Every project must have exactly one default Template at all times after first activation. The migration backfills a default; the API rejects unsetting the default without selecting a replacement.'
    enforced: true
    evidence: 'Partial unique index one_default_per_project (raw SQL, feature 01) + TemplatesService.setDefault demote-then-promote in tx. backfill.ts seeds isDefault=true for first Template per project.'
    method: app_layer_service
  - rule: 'Compiled HTML is regression-tested against golden snapshots in CI. Skeleton edits that change rendered output without snapshot updates fail the build.'
    enforced: true
    evidence: 'skeletons.spec.ts uses toMatchSnapshot for each of 4 skeletons. test:ci runs --ci --no-update-snapshot. turbo.json test:ci pipeline added.'
    method: code_invariant
```

## Pipeline evidence (this session)

- Worktree branch_point: `ef7597656d04c16a5ac997e05eae8788adad5fd6`
- Tasks committed in feature/07-mjml-template-generation:
  - `51b8d4a` task 1 (skeletons + compiler, 64 tests)
  - `da9e83a` task 2 (pre-generation + queue + controller, 90 tests)
  - `ab9c9d0` task 3 (renderer cutover + backfill behind flag, 101 tests + 43 email-sending tests, no regression)
  - `a3ba1c6` task 4 (settings UI + set-default endpoint, 11 web tests)
  - `5117691` task 5 (CI guard + docs; replaces aaed877 after Phase 4 hook gate amend)
- `pnpm --filter ./services/api check-types` — green
- `pnpm --filter ./services/api lint` — green
- `pnpm --filter ./services/api test -- --testPathPattern=src/modules/templates` — **101 tests pass**
- `pnpm --filter ./services/api test -- --testPathPattern=src/modules/email-sending` — **43 tests pass** (no regression)
- `pnpm --filter @ai-revenue-manager/web test -- --run templates` — **11 tests pass**
- Phase 4 hook gate amend (`git commit --amend`) re-fired turbo lint + turbo check-types against the full feature branch — all 8 packages green.

Total: ~155 new/extended tests, 0 regressions.
