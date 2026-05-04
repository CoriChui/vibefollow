# Plan — Feature 06: Brand profile capture

Goal: Capture visual + voice DNA of the founder's landing page into a `BrandProfile` row. Three-source pipeline: DOM extract (palette + typography from raw HTML), Claude vision pass (vibe + brand-color prominence + image hints), Claude voice pass (tone + 3 ≤120-char exemplar phrases). Backfill existing projects; auto-capture on first project activation; settings UI for review + manual override.

```yaml
# plan output
tasks:
  - id: brand-profile-module-and-dom-extract
    title: 'Scaffold brand-profile module with DOM-extract source (palette + typography from HTML)'
    description: |
      Create services/api/src/modules/brand-profile/ (module + service + dto + barrel index.ts)
      following the existing module layout (e.g. knowledge-base, templates).
      Wire the module into app.module.ts.

      Implement the first of three capture sources — the DOM extract — entirely in
      services/api. The constraint forbids a new browser dependency; reuse the SSRF-guarded
      URL fetcher (services/api/src/modules/knowledge-base/extractors/url.extractor.ts)
      which already pulls raw HTML and is called via MarkitdownClient for HTML→MD. The
      DOM extractor parses the fetched HTML (a lightweight Node HTML parser such as
      node-html-parser, or cheerio if added) and pulls:
        - hex color tokens from inline style="..." attributes and <style> blocks
          (regex over #[0-9a-fA-F]{3,8} and rgb(...)/rgba(...) normalised to hex)
          → frequency-ranked → top-4 → { primary, secondary, accent, neutral }.
        - font-family declarations from CSS rules / inline styles (split-fallback stacks,
          rank by occurrence) → { display, body, mono? }.
      The extractor returns { paletteCandidates: string[]; typography: {...}; rawHexCount: number }.
      Persists nothing on its own — pure function consumed by the orchestrator in task 2.

      Fail-soft semantics: if URL fetch fails, return rawHexCount: 0 and let the
      orchestrator fall back to vision-derived palette per business_rule 2.
    files:
      - services/api/src/modules/brand-profile/brand-profile.module.ts
      - services/api/src/modules/brand-profile/brand-profile.service.ts
      - services/api/src/modules/brand-profile/dom-extractor.ts
      - services/api/src/modules/brand-profile/dto/recapture.dto.ts
      - services/api/src/modules/brand-profile/index.ts
      - services/api/src/modules/brand-profile/CLAUDE.md
      - services/api/src/app.module.ts
      - services/api/package.json
    depends_on: []
    verification: |
      - pnpm --filter ./services/api check-types passes; module is registered in app.module.ts.
      - Unit tests in dom-extractor.spec.ts cover: (a) typical HTML with 5+ hex tokens →
        canonical 4-slot palette, (b) HTML with zero tokens → returns rawHexCount=0 and
        empty palette, (c) rgb()/rgba() inputs normalised to hex, (d) font-family stack
        parsing with multiple fallbacks.
      - SSRF guard from private-ip.ts is reused (no new outbound URL surface).
      - No Playwright / new browser dep introduced (verify package.json diff).
    test_spec: |
      services/api/src/modules/brand-profile/dom-extractor.spec.ts (Jest unit, *.spec.ts):
        - parses inline + <style> hex tokens; ranks by frequency; emits 4 slots.
        - rgb(247, 99, 12) → '#F7630C' (case-insensitive uppercase hex output).
        - empty HTML → rawHexCount === 0 and empty palette (NOT a throw).
        - typography stack: 'Inter, ui-sans-serif, system-ui' → display='Inter', body
          falls back to next stack found, mono undefined when no monospace family.
      services/api/src/modules/brand-profile/brand-profile.service.spec.ts:
        - module bootstraps in NestJS Test harness; service is injectable.
    intake_ref: 'template-generation-strategy §1.2'
    constraints:
      - 'business_rule_2_dom_zero_hex_fallback'
    integration: 'DOM extractor reuses url.extractor.ts (SSRF) — no new HTTP outbound surface.'

  - id: vision-and-voice-passes-and-orchestrator
    title: 'Vision + voice Anthropic passes; orchestrator writes BrandProfile with capturedVersion lineage'
    description: |
      Implement remaining two capture sources and the orchestrator that combines all
      three into a BrandProfile row.

      VISION pass — vision-pass.ts:
        - Calls Anthropic Messages API with claude-haiku-4-5. No Playwright — pass the
          hero region as inline base64 image fetched from the first <img> in the hero
          section (resolved during DOM extract). Output structured tool_use:
          { brandColorIndex: number, vibe: 'minimal'|'branded-card'|'editorial'|'plain',
            imageHints: { hero: 'photo'|'illustration'|'abstract' } }.
        - Falls back when no hero image: returns
          { brandColorIndex: 0, vibe: 'plain', imageHints: {} } and orchestrator marks
          the capture low-confidence.
        - Uses existing AnthropicProvider (services/api/src/modules/ai-engine/anthropic.provider.ts).

      VOICE pass — voice-pass.ts:
        - Reuses ClaudeExtractionClient pattern (knowledge-base/onboarding-import/claude-extraction.client.ts).
        - Input: headline + sub-headline + CTA copy from DOM extractor (selectors:
          first <h1>, first <h2>/<p> below it, first <a>/<button> with brand-coloured bg).
        - Output: { tone: string[], voiceSamples: string[] } where each ≤120 chars.

      ORCHESTRATOR — extends BrandProfileService:
        - capture(projectId, url, { triggeredBy: 'auto'|'manual'|'chat' }):
          1. fetch HTML via url.extractor (SSRF-guarded);
          2. run DOM extract;
          3. run vision pass (skip with default if no hero image);
          4. run voice pass over headline/sub/CTA;
          5. compose final tokens — primary = vision-selected hex from DOM palette
             (fallback: most-frequent DOM hex if visionBrandColorIndex out of bounds;
             fallback: vision-derived palette if rawHexCount === 0 per business_rule 2);
          6. INSERT a new BrandProfile row — DO NOT UPDATE — with
             capturedVersion = (max(capturedVersion) FILTER (projectId)) + 1,
             capturedFrom = url, capturedAt = now().
          7. Most-recent version is the active one (resolved by findActive(projectId)
             selecting ORDER BY capturedVersion DESC LIMIT 1).
        - Cost meter: aggregates token usage from both Anthropic calls into a
          BrandCaptureCost row (separate counter — NOT ChatBudget).
          Hard cap: $0.02/capture; abort + persist failed capture marker if exceeded.

      RECAPTURE ENDPOINT — brand-profile.controller.ts:
        - POST /api/projects/:id/brand-profile/recapture (JWT-protected via APP_GUARD).
        - Body: { url?: string } — defaults to project's stored landing URL.
        - Calls ProjectsService.getOwned(founderId, projectId) first.
        - Triggers orchestrator via Brand-Capture BullMQ queue. Returns { jobId }.
        - Emits AgentAction in the SAME transaction as BrandProfile insert when
          triggered by chat (surface='in_app_chat') or MCP (surface='mcp_stdio').
          Auto-capture also emits AgentAction with surface='in_app_chat' actor='system'.
        - GET /api/projects/:id/brand-profile returns { active, history } for settings UI.
    files:
      - services/api/src/modules/brand-profile/brand-profile.controller.ts
      - services/api/src/modules/brand-profile/brand-profile.service.ts
      - services/api/src/modules/brand-profile/vision-pass.ts
      - services/api/src/modules/brand-profile/voice-pass.ts
      - services/api/src/modules/brand-profile/cost-tracker.ts
      - services/api/src/modules/brand-profile/dto/brand-profile.dto.ts
      - services/api/src/modules/brand-profile/brand-profile.module.ts
      - services/api/src/queues/queue-names.ts
      - services/api/src/modules/brand-profile/brand-capture.processor.ts
      - services/api/prisma/schema.prisma
    depends_on:
      - brand-profile-module-and-dom-extract
    verification: |
      - POST /recapture enqueues a job; processor runs orchestrator end-to-end against
        a stubbed Anthropic client and inserts a new BrandProfile row with
        capturedVersion = previous + 1.
      - When DOM extract returns rawHexCount=0, vision-derived palette wins and capture
        STILL succeeds (non-fail per business_rule 2).
      - AgentAction row is created in the SAME prisma.$transaction as the BrandProfile
        insert (mirrors EmailSendLog pattern from send-orchestrator.service.ts:174-193).
      - Cost meter rejects captures whose Anthropic usage exceeds $0.02 and writes a
        failed_capture AgentAction with the cost reason.
      - claude-haiku-4-5 model id is hardcoded for vision pass; cache_control on system
        block; no Date.now() inlined to preserve cache stability.
    test_spec: |
      services/api/src/modules/brand-profile/brand-profile.service.spec.ts:
        - capture() with mocked AnthropicProvider + url.extractor returns BrandProfile
          v1; second call returns v2 (capturedVersion increments, never overwrites).
        - When dom-extractor returns 0 hex tokens, capture() falls back to vision palette
          and succeeds (does NOT throw).
        - Cost over $0.02 → throws BrandCaptureBudgetExceeded; no BrandProfile row
          persisted; AgentAction row records the failure.
        - voiceSamples post-process truncates >120 char samples (assert .length <= 120
          on every output sample).
      services/api/src/modules/brand-profile/brand-profile.controller.e2e-spec.ts:
        - POST recapture with no JWT → 401.
        - POST recapture with foreign-project JWT → 404 via getOwned.
        - GET brand-profile returns { active: v2, history: [v2,v1] }.
        - When triggered, AgentAction row exists with surface='in_app_chat', actor=
          'system', linked to the BrandProfile id (assert via DB query in test).
    intake_ref: 'intent_qa Q1 (three best-at-one-job sources); intake_insights template-generation-strategy'
    constraints:
      - 'business_rule_1_idempotent_versioning'
      - 'business_rule_2_dom_zero_hex_fallback'
      - 'transactional_agent_action'
    integration: 'Anthropic Messages API (claude-haiku-4-5, vision + voice); url.extractor (HTML fetch, SSRF)'

  - id: backfill-and-onboarding-hook
    title: 'Backfill BrandProfile for existing projects + auto-capture on project activation'
    description: |
      Per success_criteria: a BrandProfile row must exist for every existing project AND
      every new project created after this feature ships.

      BACKFILL — one-shot service method BrandProfileService.backfillAll():
        - Idempotent: skip projects that already have any BrandProfile row.
        - Iterates active projects, enqueues a Brand-Capture job per project with the
          project's stored landing URL (from ProductFacts.homepageUrl or Project.landingUrl).
        - Logs progress + rate-limits to 1 enqueue/sec to avoid Anthropic burst spend.
        - Exposed as a CLI script pnpm --filter ./services/api backfill:brand-profiles
          AND wired into a one-time OnApplicationBootstrap flag (env-gated:
          BRAND_PROFILE_BACKFILL_ON_BOOT=true).

      NEW-PROJECT HOOK — extend ProjectsService.create or the post-onboarding hook
      (e.g. OnboardingImportService) to enqueue Brand-Capture after the project's
      landing URL is first set ("first activation", not bare project creation per
      goal). Pass triggeredBy: 'auto' so AgentAction surface is system-attributed.

      ENV — add BRAND_PROFILE_BACKFILL_ON_BOOT to packages/shared/src/schemas/env.ts
      AND .env.example. Re-run pnpm generate:env.
    files:
      - services/api/src/modules/brand-profile/brand-profile.service.ts
      - services/api/src/modules/brand-profile/backfill.ts
      - services/api/src/modules/projects/projects.service.ts
      - services/api/src/modules/knowledge-base/onboarding-import/onboarding-import.service.ts
      - packages/shared/src/schemas/env.ts
      - .env.example
      - services/api/scripts/backfill-brand-profiles.ts
    depends_on:
      - vision-and-voice-passes-and-orchestrator
    verification: |
      - Running backfill against a seeded DB with 3 projects (one already has a
        BrandProfile) enqueues exactly 2 jobs.
      - Creating a new project + setting landing URL enqueues exactly one Brand-Capture job.
      - Re-running backfill is a no-op (idempotent).
      - BRAND_PROFILE_BACKFILL_ON_BOOT=true runs the backfill once on bootstrap and
        does not re-run on subsequent boots (guarded by a Setting flag or queue idempotency).
      - pnpm generate:env produces no diff after env additions (sanity).
    test_spec: |
      services/api/src/modules/brand-profile/backfill.spec.ts:
        - 3 projects seeded; one with existing BrandProfile → 2 jobs enqueued.
        - Two consecutive backfill runs → still only 2 jobs total (idempotency).
      services/api/src/modules/projects/projects.service.spec.ts (extend existing):
        - create() + setLandingUrl() enqueues exactly one Brand-Capture job.
        - create() without landing URL → no enqueue (auto-capture is "first activation",
          not bare creation per goal).
    intake_ref: 'intent_qa Q2 (manual entry is escape hatch, not primary)'
    constraints:
      - 'business_rule_1_idempotent_versioning'
    integration: 'BullMQ Brand-Capture queue (research §8 — new queue this feature ships).'

  - id: settings-page-brand-profile-section
    title: 'Settings page: BrandProfile at-a-glance + Re-scan button + manual override fields'
    description: |
      Extend apps/web/src/routes/projects/settings.tsx with a new "Brand profile" section
      per success_criteria.

      VIEW state:
        - GET /api/projects/:id/brand-profile via existing fetch helpers (no React Query
          per research §7 — useEffect + fetch + state).
        - 4 color swatches (primary/secondary/accent/neutral) with hex labels.
        - Sample text "The quick brown fox..." in display font; paragraph in body font.
        - vibe chip + imageHints.hero chip + first 3 voiceSamples as quoted blockquotes.
        - "Captured from <url> · v<N> · <relative time>" provenance line via Luxon helpers.

      ACTIONS:
        - "Re-scan brand from <url>" button → POST /recapture, polls GET endpoint every
          3s until capturedVersion increments, then re-renders.
        - Manual override fields: each palette swatch is editable hex input; font-family
          editable text input; voiceSamples editable. PATCH submits to a new
          PATCH /api/projects/:id/brand-profile that creates new BrandProfile version
          (capturedVersion += 1, capturedFrom='manual_edit').

      A11y: each swatch input has associated <label>; hex inputs validate /^#[0-9A-F]{6}$/i;
      invalid input disables Save button.
    files:
      - apps/web/src/routes/projects/settings.tsx
      - apps/web/src/components/brand-profile/brand-profile-section.tsx
      - apps/web/src/components/brand-profile/swatch-input.tsx
      - apps/web/src/lib/api/brand-profile.ts
      - services/api/src/modules/brand-profile/brand-profile.controller.ts
    depends_on:
      - vision-and-voice-passes-and-orchestrator
    verification: |
      - Settings page renders BrandProfile data from the API on load.
      - Re-scan button triggers POST /recapture and re-fetches once new version is
        available (mock the polling in tests with a fake timer).
      - PATCH manual override creates a new BrandProfile version (assert via API e2e).
      - Invalid hex input disables Save button.
      - All date formatting goes through date-utils.ts (no new Date(string)).
    test_spec: |
      apps/web/src/components/brand-profile/brand-profile-section.test.tsx
      (Vitest + Testing Library):
        - renders 4 swatches with correct hex labels from a mocked GET response.
        - clicking "Re-scan" calls fetch with the recapture URL.
        - typing an invalid hex into a swatch input → Save button disabled.
        - typing a valid hex + clicking Save → PATCH called with the new palette.
        - voice sample edit truncates to ≤120 chars on input.
      services/api/src/modules/brand-profile/brand-profile.controller.e2e-spec.ts
      (extends task 2's spec):
        - PATCH with manual palette → new BrandProfile row, capturedFrom='manual_edit'.
        - PATCH with invalid hex → 400 with field-level error.
    intake_ref: 'intent_qa Q2 (founders override; manual entry is escape hatch)'
    constraints:
      - 'business_rule_1_idempotent_versioning'
    integration: 'Frontend talks to /api/projects/:id/brand-profile — no SSE/streaming.'

execution_order:
  - brand-profile-module-and-dom-extract
  - vision-and-voice-passes-and-orchestrator
  - backfill-and-onboarding-hook
  - settings-page-brand-profile-section

risks:
  - 'Feature constraint "no new browser dependency" rules out Playwright; replace with first-hero <img> base64 from raw HTML. Vision pass quality is reduced for SPAs whose hero is painted by JS — DOM-extract → vision-fallback path (business_rule 2) compensates but vibe categorisation accuracy may be lower.'
  - 'Feature 07 consumes BrandProfile.vibe to pick a default skeleton. If feature 06 ships an unexpected vibe value, feature 07 breaks. Mitigation: lock the four-value enum (minimal|branded-card|editorial|plain) in packages/shared so feature 07 imports it directly.'
  - 'Anthropic budget cap of $0.02/capture is tight for haiku vision (typical ~$0.005–0.015). If hero image bytes exceed ~500KB, captures may exceed cap. Mitigation: orchestrator down-scales image to 1024px max side before encoding to base64.'
  - 'AgentAction emission on auto-capture (system-triggered) writes surface=in_app_chat actor=system, which may pollute the chat activity timeline. Acceptable per success_criteria but should be filtered in timeline UI when feature 03 ships.'
  - 'Manual-override PATCH endpoint introduces capturedFrom=manual_edit; concurrent re-scan + manual save could race on capturedVersion. Mitigation: capturedVersion derived inside the same transaction with row-level lock on Project (or SERIALIZABLE).'

assumptions:
  - 'Per intent_qa Q1, three independent best-at-one-job sources is non-negotiable; tasks 1–2 keep DOM, vision, voice as separate files (dom-extractor.ts, vision-pass.ts, voice-pass.ts).'
  - 'Per intent_qa Q2, manual entry is the escape hatch — task 4 ships editable inputs but task 3''s auto-capture is the primary write path.'
  - 'BrandProfile model already exists in schema.prisma per feature 01 (per goal "BrandProfile already created in feature 01"). Plan does NOT include a new migration for the table itself; it ONLY adds nullable provenance columns (capturedFrom, capturedVersion lineage indices) if not already present. Verified at execution time before Task 1 commits.'
  - 'Brand-Capture BullMQ queue follows existing pattern (queue-names.ts + Processor + optional Scheduler); no scheduler needed since this is on-demand, not cron.'
  - 'Hero image extraction from raw HTML: first <img> within first <section>/<header> OR fallback to og:image meta tag. SSRF guard (private-ip.ts) reused for image fetch.'
  - 'Per "no new browser dependency", services/markitdown/ is NOT modified — DOM extract is implemented in-process in services/api by parsing the same HTML the markitdown sidecar already receives. No Python sidecar work.'

coverage:
  - requirement_id: 'SC-06-01'
    text: 'A new BrandProfile row is written for every existing project (backfill) AND for every new project created after this feature ships.'
    covered_by:
      - backfill-and-onboarding-hook
  - requirement_id: 'SC-06-02'
    text: 'DOM-extract path must use the existing markitdown crawler — no new browser dependency.'
    covered_by:
      - brand-profile-module-and-dom-extract
  - requirement_id: 'SC-06-03'
    text: 'Vision pass uses claude-haiku-4-5 (cost-bounded; one call per project per capture).'
    covered_by:
      - vision-and-voice-passes-and-orchestrator
  - requirement_id: 'SC-06-04'
    text: 'Voice pass returns 3 short exemplar phrases (each ≤120 chars) usable as style anchors in template prompts.'
    covered_by:
      - vision-and-voice-passes-and-orchestrator
  - requirement_id: 'SC-06-05'
    text: 'Re-capture endpoint POST /api/projects/:id/brand-profile/recapture works idempotently; preserves capturedVersion lineage.'
    covered_by:
      - vision-and-voice-passes-and-orchestrator
  - requirement_id: 'SC-06-06'
    text: 'Settings page shows BrandProfile at-a-glance (color swatches, sample text in display + body fonts) with a Re-scan button.'
    covered_by:
      - settings-page-brand-profile-section
  - requirement_id: 'SC-06-07'
    text: 'AgentAction emitted on re-capture so chat-driven re-scans appear in the timeline.'
    covered_by:
      - vision-and-voice-passes-and-orchestrator
  - requirement_id: 'SC-06-08'
    text: 'Cost per capture ≤ $0.02. Budgeted on a separate counter from ChatBudget.'
    covered_by:
      - vision-and-voice-passes-and-orchestrator
  - requirement_id: 'BR-06-01'
    text: 'BrandProfile capture is idempotent on re-trigger; capturedVersion increments rather than overwrites.'
    covered_by:
      - vision-and-voice-passes-and-orchestrator
      - backfill-and-onboarding-hook
  - requirement_id: 'BR-06-02'
    text: 'If DOM extract returns 0 hex tokens, fall back to vision-derived palette. Never fail capture entirely.'
    covered_by:
      - brand-profile-module-and-dom-extract
      - vision-and-voice-passes-and-orchestrator

lint_commands:
  - 'pnpm lint'
  - 'pnpm check-types'
test_commands:
  - 'pnpm --filter ./services/api test'
test_coverage_pct: 0.82
```
