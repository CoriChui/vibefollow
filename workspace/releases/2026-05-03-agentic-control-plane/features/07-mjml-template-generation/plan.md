# Plan — Feature 07: MJML template generation

Goal: 4 hand-authored MJML skeletons + Claude-driven slot-fill produce 2–3 brand-aware Templates per project at first activation. Founder picks default in Settings → Templates tab. Existing email-renderer pipeline cuts over to compile from default Template. Backfill seeds defaults for legacy projects. Golden-snapshot tests prevent regression of compiled HTML.

```yaml
# plan output
tasks:
  - id: skeletons-and-compiler
    title: 'Add MJML skeletons + compile pipeline with golden snapshots'
    description: |
      Bootstrap the templates module substrate that the rest of the feature depends on.
      1. Add `mjml` (latest, pinned) to services/api/package.json.
      2. Create services/api/src/modules/templates/ with module + barrel.
      3. Hand-author 4 skeletons (minimal/branded-card/editorial/plain) using mustache slots
         {{subject}}, {{preheader}}, {{greeting}}, {{body_paragraphs}} (array), {{cta_text}},
         {{cta_url}}, {{signature}}, {{logo_url}}, and design-token placeholders
         {{brand.primary}}, {{brand.bg}}, {{brand.text}}, {{brand.font_heading/body}}.
         Include MSO conditional comments + Outlook DPI fix + prefers-color-scheme: dark.
      4. vibe-translations.ts: pure tokensFromBrandProfile(brandProfile) → DesignTokens.
      5. MjmlCompilerService.compile(skeletonName, slots, tokens): { html, text, errors[] }.
         Throws TemplateCompileError BEFORE any DB tx (FAIL-CLOSED, mirrors EmailRenderer).
      6. Golden-snapshot tests in skeletons.spec.ts. Snapshots committed under __snapshots__/.
         Lint asserts: <table layout, mso-* hooks, no <script>, no onclick=, dark-mode media.
    files:
      - services/api/package.json
      - services/api/src/modules/templates/templates.module.ts
      - services/api/src/modules/templates/index.ts
      - services/api/src/modules/templates/skeletons/minimal.mjml
      - services/api/src/modules/templates/skeletons/branded-card.mjml
      - services/api/src/modules/templates/skeletons/editorial.mjml
      - services/api/src/modules/templates/skeletons/plain.mjml
      - services/api/src/modules/templates/skeletons/skeleton-registry.ts
      - services/api/src/modules/templates/vibe-translations.ts
      - services/api/src/modules/templates/mjml-compiler.service.ts
      - services/api/src/modules/templates/template-compile-error.ts
      - services/api/src/modules/templates/__tests__/skeletons.spec.ts
      - services/api/src/modules/templates/__tests__/__snapshots__/skeletons.spec.ts.snap
      - services/api/src/modules/templates/__tests__/mjml-compiler.spec.ts
      - services/api/src/modules/templates/__tests__/vibe-translations.spec.ts
      - services/api/src/app.module.ts
    depends_on: []
    verification: |
      pnpm --filter ./services/api test -- --testPathPattern=templates passes;
      4 skeletons compile under strict mjml; lint asserts (table/MSO/script/dark-mode) green;
      pnpm lint and pnpm check-types pass after adding mjml dep.
    test_spec: |
      skeletons.spec.ts: per skeleton, snapshot match + table/mso-/no-script/no-onclick lint;
        prefers-color-scheme: dark present in branded-card + editorial.
      mjml-compiler.spec.ts: missing skeleton → TemplateCompileError('skeleton_not_found');
        mjml validation error → TemplateCompileError('mjml_validation_failed', errors[]);
        happy path returns { html, text }.
      vibe-translations.spec.ts: each vibe returns non-empty tokens; missing palette fallback.
    intake_ref: 'gaps[mjml_compile_render]; SC-07-01'
    constraints:
      - 'Skeletons compile to HTML containing <table, MSO conditionals, dark-mode media.'
      - 'Compiler throws TemplateCompileError BEFORE any DB tx (FAIL-CLOSED).'
      - 'vibe-translations lives at services/api/src/modules/templates/, NOT packages/shared.'
    integration: 'Local: registers TemplatesModule. No external integrations yet.'

  - id: pre-generation-service
    title: 'TemplateGeneratorService.preGenerateForProject + queue + persistence'
    description: |
      1. TemplateGeneratorService.preGenerateForProject(projectId): reads BrandProfile via
         BrandProfileService.findActive (feature 06), picks 2-3 skeletons by vibe:
           minimal      → ['minimal','plain','editorial']
           branded_card → ['branded-card','minimal','editorial']
           editorial    → ['editorial','branded-card','plain']
           plain        → ['plain','minimal']  (only 2)
         Builds tokens via tokensFromBrandProfile. For each skeleton: SlotFillerService
         generates slots (one Anthropic Haiku call). Persists Template + TemplateVersion in
         one prisma.$transaction. Idempotent on (projectId, brandProfileId).
         First Template gets isDefault=true via partial unique index.
         Emits AgentAction per Template via AgentActionWriter (toolName='af_pregenerate_templates').
      2. SlotFillerService: claude-haiku-4-5-20251022 forced tool-use 'emit_template_slots';
         Zod-validated; cost cap $0.04/call, $0.10/project; cache_control on stable system
         block. No Date.now / random in cacheable text.
      3. New BullMQ queue Template-Pregenerate; processor with concurrency:1.
         BrandCaptureProcessor enqueues Template-Pregenerate after BrandProfile commit.
      4. TemplatesController CRUD: GET /api/projects/:id/templates (list + previews),
         GET /preview, POST /regenerate (idempotent — clears non-default templates).
         All routes go through ProjectsService.getOwned.
    files:
      - services/api/src/modules/templates/template-generator.service.ts
      - services/api/src/modules/templates/slot-filler.service.ts
      - services/api/src/modules/templates/templates.controller.ts
      - services/api/src/modules/templates/dto/template-preview.dto.ts
      - services/api/src/modules/templates/dto/template-list-item.dto.ts
      - services/api/src/modules/templates/template-pregenerate.processor.ts
      - services/api/src/modules/templates/template-budget-exceeded.ts
      - services/api/src/modules/templates/__tests__/template-generator.service.spec.ts
      - services/api/src/modules/templates/__tests__/slot-filler.service.spec.ts
      - services/api/src/modules/templates/__tests__/templates.controller.e2e-spec.ts
      - services/api/src/modules/templates/__tests__/template-pregenerate.processor.spec.ts
      - services/api/src/queues/queue-names.ts
      - services/api/src/modules/brand-profile/brand-capture.processor.ts
    depends_on: [skeletons-and-compiler]
    verification: |
      preGenerateForProject(projectId) with seeded BrandProfile (vibe=branded_card) +
      mocked Anthropic → 3 Templates persisted, exactly one isDefault=true, 1 TemplateVersion
      each. Cost cap unit: 4th call rejected with TemplateBudgetExceeded. AgentAction count
      = templates created. pnpm test green; lint + check-types pass.
    test_spec: |
      template-generator.service.spec.ts: vibe=branded_card → 3 Templates; vibe=plain → 2;
        idempotency on (projectId, brandProfileId); cost cap; missing BrandProfile error;
        AgentAction count.
      slot-filler.service.spec.ts: valid tool-use response → typed slots; invalid → ZodError;
        identical inputs produce byte-identical request payloads (cache stability).
      templates.controller.e2e-spec.ts: GET list w/ previews; GET preview; POST regenerate
        enqueues; cross-project access denied (404 via getOwned).
      template-pregenerate.processor.spec.ts: process() calls generator; failure bubbles to
        BullMQ retry policy.
    intake_ref: 'intent_qa[2] pre-generate vs on-demand; business_rule[1] MJML-only at source'
    constraints:
      - 'MJML-only — TemplateVersion.snapshot.mjml; raw HTML never persisted.'
      - 'Cost ≤ $0.10/project; one Haiku call per skeleton.'
      - 'AgentAction emitted on Template creation.'
      - 'Idempotent — same (projectId, brandProfileId) → existing IDs.'
      - 'System blocks byte-stable for cache hit rate.'
    integration: 'External: Anthropic Messages API (haiku-4-5). Internal: BrandProfileService, AgentActionWriter, AnthropicProvider, BullMQ.'

  - id: renderer-cutover-and-backfill
    title: 'Email-renderer pipeline cutover + default-Template backfill (gated)'
    description: |
      1. TemplateRendererService.compileDraft(draft): { html, text }. Resolution:
           a. draft.templateId set → load Template + latest TemplateVersion → compile.
           b. else → project.templates WHERE isDefault=true → compile w/ draft.body* in slots.
           c. else (no default + flag off) → return null (renderer falls back to legacy).
         Throws TemplateCompileError BEFORE any DB tx.
      2. Backfill (services/api/src/modules/templates/backfill.ts +
         services/api/scripts/backfill-default-templates.ts): for each project with no
         Templates, create placeholder BrandProfile (vibe=plain) if needed, then
         preGenerateForProject forced to ['plain'] with no LLM call (generic copy from
         ProductFacts). Emits AgentAction (toolName='af_backfill_default_template').
         Idempotent. Dry-run mode prints { projectId, action }.
      3. EmailRendererService: add optional compiledHtml/compiledText to RenderInput.
         When provided, uses these for body. Unsubscribe footer + RFC 8058 unchanged.
         SendOrchestrator.sendDraft calls TemplateRendererService.compileDraft BEFORE
         opening any DB tx; passes compiled fields to EmailRendererService.render.
         TemplateCompileError surfaces as renderer-level error (existing pre-tx path).
      4. Feature flag EMAIL_RENDERER_USE_TEMPLATES (added to packages/shared/env.ts +
         .env.example + pnpm generate:env). Default 'false'. When 'true', renderer
         requires compileDraft success; when 'false', falls back to legacy bodyHtml/bodyText.
         Backfill flips flag to 'true' AFTER seeding all defaults.
      5. TemplatesService.setDefault(projectId, templateId, founderId): wraps DB swap in
         AgentActionWriter (toolName='af_set_default_template'). In same tx, demote prior
         default before promoting new (partial unique index). API rejects unset-without-
         replacement.
    files:
      - services/api/src/modules/templates/template-renderer.service.ts
      - services/api/src/modules/templates/templates.service.ts
      - services/api/src/modules/templates/backfill.ts
      - services/api/scripts/backfill-default-templates.ts
      - services/api/src/modules/email-sending/email-renderer.service.ts
      - services/api/src/modules/email-sending/send-orchestrator.service.ts
      - services/api/src/modules/email-sending/email-sending.module.ts
      - services/api/src/modules/templates/templates.module.ts
      - services/api/src/modules/templates/__tests__/template-renderer.service.spec.ts
      - services/api/src/modules/templates/__tests__/templates.service.spec.ts
      - services/api/src/modules/templates/__tests__/backfill.spec.ts
      - services/api/src/modules/email-sending/email-renderer.service.spec.ts
      - services/api/src/modules/email-sending/send-orchestrator.spec.ts
      - services/api/src/modules/email-sending/send-orchestrator.int-spec.ts
      - packages/shared/src/schemas/env.ts
      - .env.example
    depends_on: [pre-generation-service]
    verification: |
      Flag=false → all existing send tests pass unchanged.
      Flag=true + backfilled DB → drafts compile via Template; unsubscribe footer present;
      RFC 8058 headers present.
      Backfill on 3 projects → 3 plain Templates, isDefault=true each, idempotent on rerun.
      pnpm test green across services/api; lint + check-types pass.
    test_spec: |
      template-renderer.service.spec.ts: draft.templateId set + slots → MjmlCompiler called;
        no templateId + project default → compile with draft.body* in slots; flag off + no
        default → returns null; flag on + no default → TemplateCompileError; mjml error →
        thrown BEFORE tx.
      templates.service.spec.ts: setDefault writes new isDefault=true, demotes prior,
        creates AgentAction; rejects unset-only; idempotent if already default.
      backfill.spec.ts: empty DB → no-op; 3 projects, none w/ templates → 3 default plain
        Templates + 3 TemplateVersions; rerun creates 0 new rows.
      email-renderer.service.spec.ts: new compiledHtml/compiledText params take precedence;
        existing tests w/ no compiled params still pass (back-compat).
      send-orchestrator.spec.ts + .int-spec.ts: flag=false → existing tests pass; flag=true
        + seeded default → end-to-end send produces compiled HTML; EmailSendLog row in same
        tx as draft.status flip; TemplateCompileError → no EmailSendLog, no draft.status flip.
    intake_ref: 'gaps[mjml_compile_render]; SC-07-05; business_rule[2]; integration_map[EmailRenderer template-aware swap]; research §6 FAIL-CLOSED'
    constraints:
      - 'Backfill MUST run BEFORE flipping EMAIL_RENDERER_USE_TEMPLATES=true in any env.'
      - 'TemplateCompileError thrown BEFORE SendOrchestrator opens any tx.'
      - 'EmailSendLog still in same prisma.$transaction as draft.status flip.'
      - 'Default change via TemplatesService.setDefault honours partial unique + emits AgentAction.'
      - 'EMAIL_RENDERER_USE_TEMPLATES requires both env.ts AND .env.example AND pnpm generate:env.'
    integration: 'TemplateRendererService consumed by SendOrchestrator. EmailRendererService keeps FAIL-CLOSED unsubscribe gate, grows two optional inputs.'

  - id: settings-tab-template-picker
    title: '/projects/settings Templates tab — preview iframes + set-default'
    description: |
      1. Add "Templates" tab to settings.tsx between "Knowledge" and "Domain".
      2. New components under apps/web/src/components/templates/:
         - TemplatesGrid: GET /api/projects/:id/templates; renders 2-3 cards side-by-side;
           each card has sandboxed iframe (sandbox="allow-same-origin", NO allow-scripts),
           name, "Set as default" button, "Default" badge.
         - TemplatePreviewIframe: srcDoc={preview.html}.
         - RegenerateTemplatesButton: POST /regenerate; spinner while job runs; 5s poll on
           GET until length changes (matches existing apps/web idiom).
      3. Set-default flow: button → POST /api/projects/:id/templates/:templateId/default →
         TemplatesService.setDefault; toast on success; refetch list. Disable click on
         already-default row.
      4. Empty state: "No templates yet — they appear after your brand profile is captured."
         + "Capture brand now" link if BrandProfile not yet present.
    files:
      - apps/web/src/routes/projects/settings.tsx
      - apps/web/src/routes/projects/settings.test.tsx
      - apps/web/src/components/templates/TemplatesGrid.tsx
      - apps/web/src/components/templates/TemplatesGrid.test.tsx
      - apps/web/src/components/templates/TemplatePreviewIframe.tsx
      - apps/web/src/components/templates/RegenerateTemplatesButton.tsx
      - apps/web/src/lib/api/templates.ts
    depends_on: [pre-generation-service]
    verification: |
      pnpm --filter ./apps/web test passes. Manual smoke: nav to settings → Templates tab
      → see N preview iframes; click Set as default → toast + badge moves.
      pnpm lint + check-types pass.
    test_spec: |
      TemplatesGrid.test.tsx: renders N=3 iframes from API; "Default" badge on exactly one;
        clicking Set as default → POST default → refetch; empty array → empty state w/ CTA;
        500 → error state.
      settings.test.tsx (extension): clicking Templates tab renders <TemplatesGrid /> with
        projectId from URL params; tab keyboard-accessible.
      TemplatePreviewIframe.test.tsx: srcDoc set to html; sandbox attr present without
        allow-scripts.
    intake_ref: 'SC-07-04; intent_qa[2] founders curate'
    constraints:
      - 'Iframe sandbox MUST NOT include allow-scripts (defence-in-depth).'
      - 'Polling pattern (5s) matches existing idiom; no React Query, no zustand.'
      - 'All date strings via apps/web/src/lib/date-utils.ts (Luxon-only).'
    integration: 'Consumes 3 new API endpoints (list, preview, set-default, regenerate).'

  - id: ci-snapshot-guard-and-docs
    title: 'CI golden-snapshot enforcement + module docs'
    description: |
      1. CI guard: snapshot specs run via pnpm --filter ./services/api test:ci with
         --ci --no-update-snapshot flag in services/api/package.json. Wire test:ci into
         turbo.json's test pipeline (or just recipe).
      2. services/api/src/modules/templates/CLAUDE.md: public surface, skeleton authoring
         rules, snapshot maintenance, FAIL-CLOSED invariant, vibe→skeleton table, cost cap,
         AgentAction emission policy, EMAIL_RENDERER_USE_TEMPLATES flag + backfill ordering.
      3. services/api/CLAUDE.md: append "Templates pipeline" section (paragraph + link).
      4. email-sending module header: explain new compiledHtml/compiledText params.
    files:
      - services/api/package.json
      - turbo.json
      - services/api/src/modules/templates/CLAUDE.md
      - services/api/CLAUDE.md
      - services/api/src/modules/email-sending/email-renderer.service.ts
    depends_on: [renderer-cutover-and-backfill, settings-tab-template-picker]
    verification: |
      pnpm --filter ./services/api test:ci fails the build if a snapshot is missing/stale
      (manual verify by editing one skeleton without -u). pnpm lint + check-types green.
    test_spec: 'No new test code — tightens CI test pipeline. Procedural verification.'
    intake_ref: 'SC-07-07; business_rule[3]'
    constraints:
      - 'CI test command MUST use --ci --no-update-snapshot.'
      - 'Module docs follow established CLAUDE.md per-package idiom.'
    integration: 'Local-only — CI infra + docs.'

execution_order:
  - skeletons-and-compiler
  - pre-generation-service
  - renderer-cutover-and-backfill
  - settings-tab-template-picker
  - ci-snapshot-guard-and-docs

risks:
  - 'mjml dep adds ~10MB to image and ~8MB node_modules. Mitigation: pin major version, audit transitive deps once.'
  - 'EmailRendererService is load-bearing. Cutover risk mitigated by (a) optional compiledHtml/compiledText params (back-compat), (b) EMAIL_RENDERER_USE_TEMPLATES=false default. send-orchestrator specs MUST run with both flag values.'
  - 'If flag=true before backfill seeds defaults, drafts w/ no templateId + no project default throw TemplateCompileError. Mitigation: backfill flips flag at end after raw SQL count assertion.'
  - 'Snapshot drift on skeleton tweaks. Mitigation: tight per-skeleton snapshots + lint subset (table/MSO/script/dark-mode) catches semantic regressions even if snapshots accidentally update.'
  - 'business_rule 1 enforcement: code never persists raw HTML; unit test asserts no HTML on TemplateVersion.snapshot.'
  - 'business_rule 2 race: concurrency:1 BullMQ for Template-Pregenerate + setDefault demotes prior in same tx.'
  - 'business_rule 3 enforcement: ci-snapshot-guard-and-docs flips API test command to --ci --no-update-snapshot.'

assumptions:
  - 'intent_qa[1]: MJML over raw HTML is non-negotiable; plan bans raw HTML on TemplateVersion + adds enforcement test.'
  - 'intent_qa[2]: Founders curate, never compose; Settings tab exposes only Set-as-default + Regenerate; no inline editor (chat refinement is feature 08).'
  - 'Draft.templateSlots Json? exists per feature 01 schema (verified).'
  - 'AgentActionWriter.execute() with surface=in_app_chat for system-driven generation.'
  - 'BrandProfile.vibe enum (4 values) maps to skeleton names with one rename: branded_card → branded-card filename.'
  - 'claude-haiku-4-5 suitable for short-form copy; pricing table reused from chat module.'
  - 'No markitdown sidecar needed; MJML compile is in-process Node, synchronous.'

coverage:
  - { requirement_id: 'SC-07-01', text: '4 MJML skeletons compile + render correctly', covered_by: [skeletons-and-compiler] }
  - { requirement_id: 'SC-07-02', text: 'TemplateGeneratorService picks 2-3 by vibe + pre-generates on first activation', covered_by: [pre-generation-service] }
  - { requirement_id: 'SC-07-03', text: 'TemplateVersion has { mjml, designTokens, slots, subjectSamples[] }', covered_by: [pre-generation-service] }
  - { requirement_id: 'SC-07-04', text: 'Settings → Templates tab + previews + Set-as-default', covered_by: [settings-tab-template-picker, renderer-cutover-and-backfill] }
  - { requirement_id: 'SC-07-05', text: 'email-renderer compiles from defaultTemplate; existing draft tests pass', covered_by: [renderer-cutover-and-backfill] }
  - { requirement_id: 'SC-07-06', text: 'Cost ≤ $0.10/project for 2-3 variants', covered_by: [pre-generation-service] }
  - { requirement_id: 'SC-07-07', text: 'CI golden-snapshot tests fail build on divergence', covered_by: [skeletons-and-compiler, ci-snapshot-guard-and-docs] }
  - { requirement_id: 'SC-07-08', text: 'AgentAction emitted on Template creation + default change', covered_by: [pre-generation-service, renderer-cutover-and-backfill] }
  - { requirement_id: 'BR-07-01', text: 'MJML-only at source; raw HTML never persisted', covered_by: [skeletons-and-compiler, pre-generation-service] }
  - { requirement_id: 'BR-07-02', text: 'Exactly one default Template per project after first activation', covered_by: [renderer-cutover-and-backfill] }
  - { requirement_id: 'BR-07-03', text: 'Compiled HTML regression-tested via golden snapshots in CI', covered_by: [skeletons-and-compiler, ci-snapshot-guard-and-docs] }

lint_commands: ['pnpm lint', 'pnpm check-types']
test_commands: ['pnpm --filter ./services/api test', 'pnpm --filter ./apps/web test']
test_coverage_pct: 0.92
```
