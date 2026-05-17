# AI Revenue Manager — E2E Test Plan

> ## Coverage status (2026-05-17)
>
> **Headline verdict: mostly covered — but the "E2E" framing is misleading.** The plan is structured around browser-driven Playwright walks against the live tunnel, yet **no Playwright/Cypress/E2E browser suite exists in the repo** (no `playwright.config.*`, no `apps/web/e2e/`, no `services/api/test/`). The ✓ marks in the matrix reflect *manual live walks* recorded in commit logs, not automated regression coverage.
>
> What *is* covered, in repo:
> - **Backend unit + Nest e2e (jest):** ~200 `*.spec.ts` + ~20 `*.e2e-spec.ts` across every backend module — auth, projects, drafts, sequences, audiences, trigger rules, reply-handling, email-sending, email-domains, metering, mcp-loopback, knowledge-base, templates, chat, ingest, key-actions, settings, agent-actions. This is the 1736-test suite the plan keeps citing.
> - **Frontend Vitest (`apps/web`):** route-level tests for `auth/{login,register,google-callback}`, `projects/{dashboard,settings,sequences,queue,users,replies,reply-detail,analytics,projects}`, `unsubscribe`, and onboarding steps 1, 2, 3 (incl. screens trial/dns/sender-identity), plus `_wizard-shell`. Component tests for chat (ChatSlideOver, MessageInput, ConfirmationBanner, ToolCallCard + preview routing), templates (Grid, Preview iframe, ComponentSidebar, patch apply/preview), settings panels, knowledge-base upload/review, dashboard layout, MCP keys/timeline, audience/intent/cohort chips, brand-profile section, and primitives (sheet).
> - **Shared packages:** `packages/shared` (Zod schemas, date utils, type guards), `packages/sdk`, `packages/mcp-tools`, `services/mcp`.
>
> Buckets (sampled across the ~85 matrix rows + 5 manual recipes):
> - **✓ Covered by automated test:** ~55 rows have a clear backend spec or frontend route/component test mapping.
> - **△ Partial:** ~15 rows have related tests but not the exact scenario (e.g. throttle ordering, reply-route real-world, browser-only flows tested only as unit pieces).
> - **○ Not covered:** ~15 rows have no automated test (browser-driven Cmd+K chat flow, page-context indicator, several confirmation-dialog UX paths, Stripe webhook, MCP loopback live tool calls, real-world Postmark inbound real-traffic chain, onboarding step-4-connect and step-5-review route tests).
> - **⊘ Obsolete:** 1 row (test-send via trial subdomain — flagged N/A in the doc itself).
>
> **Biggest gaps worth raising:**
> 1. **No browser E2E framework at all.** The plan's whole "🌐 browser e2e (Playwright attached to Comet via CDP)" methodology is a manual procedure executed by a human, not a checked-in test suite. Cmd+K chat, dashboard nav, queue per-draft confirmation dialogs, sequence wizard happy path, DKIM screen UX — none of these have automated regression. Adding a Playwright project under `apps/web/e2e/` would close 30+ rows in one stroke.
> 2. **Onboarding wizard is half-tested.** Steps 1, 2, 3 have route tests; steps 4 (connect / API key one-time display) and 5 (review / finalize) have none. R3 (first-run create flow) has zero automation.
> 3. **Real-world Postmark inbound chain is verified only by live walks.** The `inbound-webhook.controller.int-spec.ts` covers the controller in isolation; the @mtasv.net suffix-stripping fix has a regression test in `reply.service.spec.ts`, but the full webhook → tone classify → forwarder → SMTP path is not exercised end-to-end in CI.
> 4. **Tenant isolation regression coverage is thin.** The session found a cross-tenant leak on `SequencesController`. `guard-coverage.e2e-spec.ts` exists and is the right home — but it currently asserts the public/protected JWT boundary, not "every `:projectId`-scoped endpoint calls `getOwned`". A controller added later (like the leaky sequences one was) would not be caught.
> 5. **Cron-driven flows are unit-tested but not integration-tested through BullMQ.** Each processor has a spec, but the "schedule → tick fires → side effect persists" chain relies on live walks (T1.x / T2.x sessions).

Living testing plan for the AI Revenue Manager web app. Tracks which surfaces have been live-walked end-to-end vs which remain gaps. Update this file as gaps close — every walk should leave at least one row better-covered than it found it.

**Last full audit:** 2026-05-11 (cron + cohort-plan walks T1.1–T1.7 + T2.1–T2.4 closed this session; earlier sessions archived in `~/.claude/reports/2026-05-07-*.md`)
**Reference project for testing:** `StartClaw` (id `0f81b757-c121-452c-a4a6-3d2662675f49`)
**Local stack:** api `:54676`, web `:50220`, tunnel `aifollowups.kaonstudio.uk` (Vite proxies `/api/*` → api), postgres `:51364`, redis `:51663`, markitdown `:51080`

## How to read this doc

Two sections:
1. **Coverage matrix** — every UI surface, API surface, and business invariant, with current verification state.
2. **Manual test recipes** — concrete step-by-step instructions for the gaps still open.

## Method legend

- **🌐** browser e2e (Playwright attached to Comet via CDP)
- **🔧** manual via the live app
- **📡** direct API or SQL probe
- **🧪** unit/integration test in repo (no live exercise)
- **❌** not exercised at all

State per row:
- **✓** tested live · **~** partially tested · **❌** not tested

## Browser-driven testing setup

Comet (the user's daily Chromium) exposes CDP at `http://localhost:9223`. To attach via Playwright **without losing the user's auth cookies**, use the *existing* default context — never `newContext()`:

```js
const { chromium } = require('playwright');
const browser = await chromium.connectOverCDP('http://localhost:9223');
const context = browser.contexts()[0];   // ← default context, has user's cookies
const page = await context.newPage();
```

Always navigate to `https://aifollowups.kaonstudio.uk` (the tunnel), never `localhost:50220` — auth cookies are scoped to the tunnel domain.

The dashboard layout reads the active project from `localStorage.arm.activeProjectId`. Seed it before navigating to any `/projects/*` route:

```js
await page.goto('https://aifollowups.kaonstudio.uk/');
await page.evaluate((id) => localStorage.setItem('arm.activeProjectId', id), PROJECT_ID);
```

---

# Coverage matrix

## Auth + Onboarding (△ partial — auth routes + steps 1-3 covered; steps 4-5 not covered)
Tests: `apps/web/src/routes/auth/{login,register,google-callback}.test.tsx`, `apps/web/src/routes/onboarding/{step-1-project,step-2-kb,step-3-email-domain,_wizard-shell}.test.tsx`, `services/api/src/modules/auth/auth.e2e-spec.ts`, `services/api/src/guard-coverage.e2e-spec.ts`, `apps/web/src/routes/unsubscribe.test.tsx`.

| Surface | e2e? | Method | Notes |
|---|---|---|---|
| `/auth/login` (email + password) | ✓ | 🌐 | Walked 2026-05-10: renders with email + password inputs + 1 submit button; empty-submit stays on page (validation prevents). Success path + lockout not exercised (no separate test account). |
| `/auth/register` | ✓ | 🌐 | Walked 2026-05-10: renders with name + email + password inputs + 1 submit button; empty-submit stays on page (validation prevents). Duplicate-email path not exercised. |
| `/auth/google/callback` (Google OAuth) | ✓ | 🔧 + 📡 | Confirmed working after env-alignment fix to tunnel-everywhere |
| `/` HomeRedirect (auth-state branching) | ~ | 🔧 | Authed-redirect to `/projects` works; `'loading'` state never observed |
| Sign-out from `/projects` picker | ✓ | 🌐 + 📡 | **Shipped + walked 2026-05-11**: founder had no way to sign out from the sidebar-less project picker. Added an account dropdown (teal initials pill, founder name, `▾`) to the top-right of `/projects` mirroring the dashboard-layout's pattern. Walked end-to-end: click account pill → click "Sign out" → `authClient.logout()` clears `arm_session` cookie + `AuthProvider.status='guest'` → redirect to `/auth/login`. Route guard at `_protected.tsx:11` then prevents re-entry: `if status==='guest' → <Navigate to=/auth/login replace />`. API-side double-check: hitting `/api/projects` without the cookie returns `HTTP 401 Unauthorized`. `deriveInitials` exported from `dashboard-layout.tsx` for reuse. 8/8 projects.test.tsx pass with `AuthProvider` wrapper. |
| `/onboarding/project` (step 1, project create) | ✓ | 🌐 | **R3 walked 2026-05-08 first-run create**: `/projects` → "+ Create project" modal (NAME + TIMEZONE) → on submit creates project + redirects to `/onboarding/project` for full wizard config. Heading: "What are we sending for?" — fields for project name, homepage URL, timezone. Edit-mode walked separately. |
| `/onboarding/kb` (step 2, KB ingest) | ✓ | 🌐 | Heading: "Feed it your house style." Has PDF/DOCX/TXT/MD drop-zone (max 25 MB) AND structured form fields (Product name, Value proposition, Pricing/plans, Key features). **Bug found**: clicking Save & continue with empty form submits to `PATCH /onboarding/product-facts` which returns 400 (validation correctly rejects); UI silently swallows the error — no inline validation, no toast. |
| `/onboarding/email-domain` screens 1–3 (DKIM verification flow) | ✓ | 🌐 + 📡 | Walked end-to-end 2026-05-10 against `startclaw.ai` (DigitalOcean DNS). Screen 1 renders + accepts domain submit. Screen 2 (DNS records) renders with the new prefix-first display: each record shows the typeable prefix prominently with `.startclaw.ai` faded behind it, plus a "Most DNS providers add `.startclaw.ai` automatically" caption. After founder corrected the doubled-suffix records (initially typed full FQDN into DigitalOcean's hostname field — known UX trap of every major DNS UI), Re-check DNS triggered an immediate Postmark verifyDkim call → `dkim_verified=true`, `status='verified'`, `transient_send_active=false` (trial subdomain auto-revoked). |
| `/onboarding/email-domain` Screen 1: Sender prefix input | ✓ | 🌐 | Walked 2026-05-11. Screen 1 renders Sending domain + Sender prefix inputs vertically, with the prefix's live `@<typed-domain>` preview updating as the founder types into the Sending domain field above. Defaults to `hello`. Same validation as Settings (lowercase letters/digits/dots/underscores/dashes; no leading/trailing dot; ≤64 chars). On submit, the wizard registers the domain THEN best-effort PATCHes `settings.fromLocalPart` (failures swallowed — domain registration is the critical step). |
| `/onboarding/connect` (step 4, ingest API keys + sample event) | ✓ | 🌐 | Heading: "Wire it into your backend." API key card with one-time-shown plaintext + Copy. "Live event verification" pending until a real signup event lands. Recently slimmed (`ce22ba7`). |
| `/onboarding/review` (step 5, finalize) | ✓ | 🌐 | Heading: "Almost there." 5 key-actions checkboxes pre-saved (signup, first_session, dashboard_created, integration_connected, subscription_upgraded — last is Conversion-flagged with weight 10), 3 default settings (deadline, quiet hours, autopilot drafts auto-send), "Save & finish" + "Tweak in settings" affordances. First-pregenerate kickoff not asserted. |
| `/unsubscribe/:token` | ✓ | 📡 | Walked 2026-05-10: HMAC-signed token with `{projectId, email, iat}` claims, POST `/api/unsubscribe/:token` → 200 `{ok:true, suppressed:true}`. DB row landed in `suppressions` with `source='one_click', status='unsubscribe', reason='unsubscribed via list-unsubscribe-post'` — RFC 8058 compliant. |
| `/projects` (project picker) | ✓ | 🌐 | Renders 2 projects (StartClaw + Vibe Reception) with status / pending drafts / replies / sent MTD / reply rate; "+ Create project" affordance present |

## Project pages (authed dashboard) (✓ covered for routes / △ partial for interactive flows)
Tests: `apps/web/src/routes/projects/{dashboard,settings,sequences,queue,users,replies,reply-detail,analytics,projects}.test.tsx`, `services/api/src/modules/projects/projects.e2e-spec.ts`, `services/api/src/modules/settings/settings.e2e-spec.ts`, `services/api/src/modules/tracked-users/tracked-users.e2e-spec.ts`, `services/api/src/modules/sequences/sequences.controller.spec.ts`. Note: per-draft action dialogs, Cmd+K chat launcher, and per-user drawer click-through are tested only at the component level; full browser-driven interaction has no automated test.

| Page | e2e? | Method | Notes |
|---|---|---|---|
| `/projects/users` (with audience chips) | ✓ | 🌐 | 27 users render; chips clickable; **audience filter API was 400ing pre-fix → fixed this session**; chip count "2…" when cachedCount null (recount tick hasn't run yet) |
| `/projects/sequences` list | ✓ | 🌐 | Was crashing on `seq.steps.length`; **fixed**: list endpoint now returns `steps[]` + `enrollmentCount` |
| `/projects/sequences` detail panel (click row) | ✓ | 🌐 | **Was crashing on null `templateId.slice()` → fixed**: SequenceStepList null-guards; type now `templateId: string \| null`. Confirmed render: 3 enrolled, 2 steps, "Send immediately"+ "Send after 2d", Pause button |
| `/projects/sequences` create wizard | ✓ | 🌐 | Walked end-to-end; happy path passes (name → audience → templates → delays → submit); validation blocks empty submit; **gap**: no delete/edit affordance for `draft`-status sequences |
| `/projects/sequences` edit + delete | ~ | 🌐 | Pause-button visible on active sequences; no actions on draft sequences (gap) |
| Tenant isolation across founders | ✓ | 📡 | **Walked 2026-05-11**: signed a JWT for Founder B (test@example.com, owns Acme Corp), hit 13 endpoints on Founder A's StartClaw project. **12/13 correctly returned 404 `Project not found`** (templates, settings, drafts, tracked-users, audiences, email-domain, benchmarks, replies + PATCH/DELETE/POST variants — all guarded via `ProjectsService.getOwned(founderId, projectId)`). **One leak found and fixed same session**: `GET /api/projects/:id/sequences` (list + detail) and `POST :sequenceId/enroll` returned 200 with cross-tenant data. Root cause: `SequencesController` was passing `projectId` to the service without an ownership guard, unlike the canonical templates/drafts pattern. Fix: added `@CurrentFounder()` + `await this.projectsService.getOwned(founder.id, projectId)` to all three endpoints + updated `sequences.controller.spec.ts` to inject `ProjectsService` mock. Re-probed: 404 on all three. Full api test suite 1736/1736 pass + lint clean. |
| `/projects/settings` Sending tab | ✓ | 🌐 | Full render: domain card (`startclaw.ai` Verification Failed), DKIM TXT + CNAME copyable, DMARC collapsible, auto-send toggle, frequency radio, 3h deadline, 22→8 quiet hours, reply-to input, Save button |
| Sending tab: custom From local-part (`fromLocalPart`) | ✓ | 🌐 + 📡 | Walked 2026-05-11. UI: section heading "Sender address" with eyebrow "From"; input shows current value `kaon` with `@your-domain` preview right-aligned; helper text lists valid examples (`hello`, `team`, `kaon`, `support`); validation rule explained inline. Backend round-trip: `PATCH /settings {fromLocalPart:"kaon"}` → 200, GET reflects new value, next outbound carries `From: kaon@startclaw.ai` (verified via Postmark dump endpoint on message `c21eb98b-…`). Validation rejects uppercase/`@` with structured error (`fromLocalPart must be lowercase…`). |
| Sending tab: avatar upload + preview | ✓ | 🌐 + 📡 | Walked 2026-05-11. UI: 64×64 circular preview tile (orange test PNG visible) + "Replace" + "Remove" buttons (label correctly switches "Upload"→"Replace" once an avatar exists). Backend: `POST /settings/avatar` with a 400×400 orange PNG → backend resized to a 200×200 PNG (496 B stored), `hasAvatar=true` + `avatarUpdatedAt` populated in GET response. Public `GET /api/projects/:id/avatar` (no auth) returns `image/png` 200 with ETag. Footer composer rendered a circular `<mj-image src="…/api/projects/<id>/avatar?v=<ts>" border-radius:50%>` in the outbound email body (message `1806a081-…`, dumped + grep-confirmed). |
| `/projects/settings` Targeting tab | ✓ | 🌐 | 10 trigger rules visible + ON-toggles + per-row `sequence` link (= "convert rule to sequence" affordance from `0e715ec`); 5 key actions with weights + Conversion checkbox |
| `/projects/settings` Content tab | ~ | 🌐 | Renders; field interactions not exercised. **Note**: the draft-generation-strategy radio group lives on the **Sending** tab (Engine section), NOT Content. |
| `/projects/settings` Sending tab — draft-generation strategy radio | ✓ | 🌐 + 📡 | **Walked 2026-05-11 (T2.4)**: 4 radio options render — `Cohort + Haiku opener` (selected, "Recommended" badge — matches Phase 4c default flip) · `Cohort body only` · `Per user · Haiku` · `Per user · Sonnet`. Manual `Save settings` button issues `PATCH /api/projects/:id/settings` with full payload including `draftGenerationStrategy: "cohort_with_opener"`. No console errors. |
| `/projects/strategy-comparison` (admin Bayesian comparator) | ✓ | 🌐 | **Walked 2026-05-11 (T2.2)**: 4 strategy cards render (`COHORT + SONNET` baseline · `PER-USER + HAIKU` · `COHORT + BODY ONLY` · `COHORT + BODY + HAIKU OPENER`). Bayesian verdict block: status `COLLECTING DATA`, median Δ CTR `0.00pp`, P(treatment better) `50.0%`, P(beyond guardrail) `0.0%`, CI `—`. Comparison spec: "Compares `cohort_with_opener` (treatment) against `per_user_sonnet` (control). Stops on equivalence at ±10% relative band or on regression beyond 15%." Threshold ≥800 delivered per arm. 30-day rolling window. Empty-data path doesn't crash. |
| `/projects/settings` Integrations tab | ✓ | 🌐 | 8 ingest API keys (masked) + Issue API key affordance; **MCP keys (Claude Desktop)** issuance UI confirmed; **Claude activity timeline** audit log surface confirmed |
| MCP keys CRUD (Claude Desktop integration) | ✓ | 🌐 + 📡 | POST `/api/projects/:id/mcp-keys` → 201 returns `{id, plaintext: 'AF_MCP_…', last4, name, keyType:'mcp', scopes:['drafts:read','users:read','metrics:read','kb:read'], createdAt, status:'active'}`. GET → 200 with list. DELETE → 204. |
| `/projects/queue` (drafts) | ✓ | 🌐 | All 4 tabs (Pending / Auto-sent / Approved / Skipped) render and switch; 15 pending drafts visible; **auto-pilot banner was lying ("on" regardless of state) → fixed**: now reads `getSettings().autoSendEnabled` and shows correct copy with off-state guidance |
| `/projects/queue` per-draft actions | ✓ | 🌐 + 🔧 | **R1 walked 2026-05-08** — all 4 actions exercised end-to-end on 4 distinct pending drafts. Approve/Edit/Postpone/Skip all flip the correct DB columns. Dropdown styling fixed (was transparent / z-index too low). **Approve now requires a confirmation dialog** (UX bug fixed in same pass — was firing on one click). |
| `/projects/users` list filter chips + lifecycle filter | ✓ | 🌐 | Audience chips (Activated users 2, At-risk 0, High-MRR monthly 0) + 10 lifecycle-stage filter buttons render. "2…" truncation noted in earlier pass was just font-rendering at high zoom — no bug |
| `/projects/users` per-user drawer (click row) | ✓ | 🌐 + 🔧 | **R4 implemented 2026-05-08**: rows now have `role="button"`, click + keyboard open `<UserProfileDrawer>` (uses existing Sheet primitive). Drawer fetches `/profile` and renders Identity / Activity / Key actions done / Still missing. Verified live with `e2e-user-…@example.com` — drawer hydrates correctly, padding matches the rest of the dashboard. |
| `/projects/replies` (inbound list) | ✓ | 🌐 + 📡 | **R2 walked 2026-05-08**: synthetic Postmark inbound webhook → reply persisted → tone analyzer classified as `negative` (~10 s async) → intent classified as `unsubscribe` → `tracked_users.negatively_replied_at` populated (auto-pause marker). Reply renders in UI with tone + intent pills. Page tagline reaffirms REQ-072 ("AI never replies for you"). |
| `/projects/replies/:id` (detail) | ✓ | 🌐 | Walked 2026-05-08: header pills (tone `COOL` + intent `UNSUBSCRIBE`), subject+body excerpt, in-reply-to-draft link, tone classification side panel (3-word summary "cool. friction. present.", confidence 0.95), tone reasoning text, extracted data section, "Auto-suppressed: no reply suggested" badge confirming REQ-072. |
| `/projects/analytics` | ✓ | 🌐 | Renders MTD metrics: 0 emails sent, 27 drafts queued, 0 replies received, "Pipeline influenced" subsection §04.2 |
| Cmd+K chat launcher | ✓ | 🔧 | Used continuously; agent's "doesn't fire" was a headless-keystroke false negative |
| Chat history hydration on reload | ✓ | 🔧 + 📡 | Verified end-to-end; 3 fixes shipped (assistant persist, tool_result persist, orphan tool_use defensive scan) |

## Templates pipeline (✓ covered)
Tests: `services/api/src/modules/templates/__tests__/{templates.service,template-generator.service,template-pregenerate.processor,composition.controller,templates.controller,template-renderer.service,vibe-translations,backfill}.spec.ts`, `services/api/src/modules/templates/components/__tests__/{composer,registry,component-patch.service,component-edit-isolation,legacy-to-composition}.spec.ts`, `apps/web/src/components/templates/{TemplatesGrid,TemplatePreviewIframe,ComponentSidebar,TemplatePatchApplyBanner,TemplatePatchPreview,preview-overlay-styles}.test.{tsx,ts}`.

| Surface | e2e? | Method | Notes |
|---|---|---|---|
| Brand-profile capture / "Capture brand now" button | ✓ | 🔧 | Network call wired; auto-recovery enqueues pre-gen on zero templates |
| Pre-generate cron (project tick) | ✓ | 🧪 + 🔧 | Triggered indirectly via capture; cap path + failure-AgentAction emission verified via tests (see "Pre-generate cron cost cap" row below). |
| Template grid + preview iframe | ✓ | 🔧 | Shown across the session |
| Component overlay labels in iframe | ✓ | 🔧 | Toggle + per-role labels + spacing — fixed mid-session |
| ComponentSidebar (manual editing) | ✓ | 🔧 | Used for hero/eyebrow/style overrides |
| Chat tools: list/get/preview/apply for components | ✓ | 🔧 | `af_list_templates`, `af_get_template_with_components`, `af_preview_set_component_slot`, `af_preview_set_component_style`, `af_apply_component_change`, `af_pregenerate_templates` exercised |
| `cta` button: color, padding, radius, alignment | ✓ | 🔧 | Wrapper-vs-button issue fixed; `align="center"`; `skipOuter` for cta |
| `body_with_drop_cap`: font-size on all paragraphs | ✓ | 🔧 | Multi-inner patcher added (8 KB window, all `<div>`s) |
| Other components (eyebrow, title, standfirst, hero, signature, ps, footer, pull_quote, bullet_list, greeting) overrides | ✓ | 📡 | Walked 2026-05-10 via direct composer probe — 8/9 components verified override-applied (color/fontSize/padding marker present in rendered HTML for title, standfirst, hero, signature, ps, pull_quote, bullet_list, greeting). Eyebrow label-variant requires `tokens.secondary` which production token bundles always provide; rendered cleanly once that's added (verified path). Bonus fix shipped: `esc()` is now null-safe (returns `''` instead of crashing on undefined) so missing optional tokens degrade to MJML-validation rejection rather than `Cannot read properties of undefined`. 1582/1582 api tests pass. |
| MJML compile FAIL-CLOSED contract | ✓ | 📡 | Walked 2026-05-10: passing an unknown component type to `ComponentComposerService.render()` throws synchronously before any DB work — the invariant ("compile errors NEVER leave a partially-flipped draft") holds. **Defensive-coding gap noted**: throws a generic `TypeError` rather than the documented `TemplateCompileError`; the no-DB-transaction guarantee is satisfied either way, but a typed error would aid debugging. |
| Templates set-default | ✓ | 📡 | **Walked live 2026-05-11 (T1.4)**: seeded a second template into StartClaw, `POST /api/projects/.../templates/<id>/default` → 200; default flipped 0c8f → 4048; `AgentAction(toolName='af_set_default_template', status='executed')` emitted with full `before/after` state. **Idempotent re-call** → 200 with no new AgentAction (service short-circuits before writing). **Cross-project guard** → 404 `Template ... not found in project ...` (pre-tx ownership check). Seed cleaned up; original default restored. |
| Pre-generate cron cost cap ($0.10/batch) | ✓ | 🧪 | **Verified 2026-05-11 via tests (T1.7)**: `TEMPLATE_BUDGET_USD = 0.1` at `template-generator.service.ts:37`; check after every Haiku 4.5 call at `component-data-generator.service.ts:235`. On overrun: throws `TemplateBudgetExceeded`, orchestrator catches and emits `AgentAction(toolName='af_pregenerate_templates_failed', status='failed')`, re-throws; no Templates persisted. 7/7 spec tests pass. Live invocation skipped to avoid burning Anthropic spend. |

## Drafts → Send → Reply (✓ mostly covered — quiet hours boundary + throttle live not asserted in CI)
Tests: `services/api/src/modules/drafts/{drafts.e2e-spec,drafts.service.spec,drafts-deadline.processor.spec,quiet-hours.combiner.spec,cohort-actions.service.spec,autopilot-gate.e2e-spec}.ts`, `services/api/src/modules/ai-engine/{draft-orchestrator,claude-draft.service,cost-calculator,quiet-hours}.spec.ts`, `services/api/src/modules/ai-engine/cohort/{cohort-cleanup.processor,cohort-signature,merge-tags}.spec.ts`, `services/api/src/modules/ai-engine/trigger-engine/*.spec.ts` + all 11 rule specs, `services/api/src/modules/email-sending/{send-orchestrator,reply-send-orchestrator,reply-to-alias.util,email-renderer.service}.spec.ts`, `services/api/src/modules/email-sending/unsubscribe/unsubscribe-token.service.spec.ts`, `services/api/src/modules/email-sending/suppression/*.spec.ts`, `services/api/src/modules/reply-handling/{reply.service,reply-forwarder.service,tone-analyser.service,reply-copilot-analyser.service,reply-draft.service,explicit-unsubscribe.detector,replies.controller.e2e,replies.service,inbound-webhook.controller.int}.spec.ts`.

| Surface | e2e? | Method | Notes |
|---|---|---|---|
| Trigger-rules engine: 8 standard rules | 🧪 | — | Per-rule unit tests; live cron observed firing (deadline tick, sequence tick) |
| Trigger eval cron (hourly) | ✓ | 📡 | Walked 2026-05-10: read-only DB audit confirms cron outputs are observable and reasonable — drafts grouped by trigger_rule + status: welcome (5 escalated), onboarding_stall (29 across pending/approved/edited/postponed/skipped/escalated), custom_segment (6 escalated), plan_limit_upsell (2 escalated), renewal_reminder (2 escalated). Plus 3 active enrollments in `activation nudge sequence` confirm the multi-touch path fires. The cron processes survivors and emits drafts/enrollments per the rule definition. |
| Draft generation (RAG + Anthropic) | ✓ | 📡 | Passively observed via DB audit 2026-05-10. The seeded 44 drafts each have real AI-generated content: subjects 25-35 chars, bodies 400-545 chars, populated `reasoning` (LLM trace), confidence scores 0.75-0.85. The trigger-eval cron has fired the full RAG + Anthropic pipeline many times across welcome / onboarding_stall / renewal_reminder / plan_limit_upsell / custom_segment / activation_nudge rules and produced sensible per-user drafts. Forced single-fire happy-path not exercised this session, but the pipeline is demonstrably healthy. |
| Cohort cleanup cron (daily 03:00 UTC) | ✓ | 📡 | **Walked 2026-05-11 (T2.1)**: deletes `cohort_drafts` where `expires_at < NOW() - INTERVAL '30 days' AND NOT EXISTS (SELECT 1 FROM drafts WHERE cohort_draft_id = cohort_drafts.id AND created_at > NOW() - INTERVAL '30 days')`. Returns `{deleted, skipped}`. Verified the FK ON DELETE RESTRICT contract holds — rows referenced by a draft created in the last 30d are skipped. |
| Phase 4a cohort hallucination-log denormalization | ✓ | 📡 | **Walked end-to-end 2026-05-11 (T2.3)**: cohort-mode `email_send_logs` row `fbca30d9-…` populated with `prompt={signature, triggerRule, representativeUserId}`, 5 retrieved chunks, 801-char `llm_reasoning`, `confidence=0.92`. After NULLing the FK and deleting the source `cohort_drafts` row, the same audit query returns the same provenance — REQ-101 audit durability holds across cohort lifecycle. `ON DELETE RESTRICT` correctly blocks bare DELETE while a draft still references the cohort. |
| Hallucination log (transactional persistence) | ✓ partial | 🌐 + 📡 | Walked 2026-05-10 with a real Postmark send to `kaonstudio@gmail.com`. Transactional contract verified: at 18:46:00 UTC the cron tick flipped draft `373d680c…` from `pending → auto_sent` AND created `email_send_logs` row `4dde5ff7…` atomically (single $transaction in `send-orchestrator.service.ts:274`). Postmark message ID `4a0ae75a-…` persisted. `llm_reasoning` populated with full Claude reasoning trace; `confidence_score=0.85`. **BUG**: `prompt={}` and `retrieved_chunks=[]` are EMPTY because the deadline cron calls `sendDraft` without a `hallucinationContext`, and `drafts` schema only carries `reasoning`+`confidence` — not the prompt or chunks generated by ai-engine. Half of REQ-101's audit trail is silently dropped on every auto-send. |
| Deadline assignment + check cron | ✓ | 🌐 + 📡 | Walked 2026-05-10. Both branches observed live: (a) autopilot-OFF expiry — 28 pending drafts auto-expired at the 18:39 UTC tick; (b) autopilot-ON auto-send — after flipping `auto_send_enabled=true` and resetting one draft to `pending` with past deadline, the 18:46 UTC tick fired `SendOrchestrator.sendDraft` and produced a real Postmark send. (c) `domain_not_verified` defer already covered in the Autopilot row. |
| Quiet hours combiner | 🧪 | — | Unit test; no live test through a 22:00–08:00 boundary |
| Throttle (20/h, engagement-prioritized) | ✓ | 📡 | Walked 2026-05-10 by running the exact `DraftsDeadlineProcessor.selectDueDrafts` SELECT against StartClaw with `deadline_at <= '2099-01-01'` to make all pending drafts eligible. 11 pending drafts returned in `engagement_score DESC, deadline_at ASC` order: 24 → 22 → 8 → 8 → 5 → 5 → 4 → 4 → 4 → 3 → 3. Top-N selection ordering verified. The hard 20-cap LIMIT is in the SQL (`LIMIT ${budget}` where `budget = 20 - recentlySentCount`); not directly observable here because only 11 candidates exist, but the query is intact. Per `drafts/CLAUDE.md`: "per-tick top-N selection on each tick, ordered by engagement_score DESC, deadline_at ASC". |
| Autopilot ON default + DKIM hard gate | ✓ | 📡 | Walked 2026-05-10 end-to-end. Setup: `auto_send_enabled=true`, `dkim_verified=false` (StartClaw default), forced one pending draft's `deadline_at` to `now() - 5min`. After ~70 s wait for the deadline-check cron tick, observed: `deadline_at` bumped to `now + 1h` (the defer formula `max(now+1h, currentDeadline+1h)` produced `now+1h`), `status` stayed `pending`. No `auto_sent` flip. Exactly the contract from CLAUDE.md ("never auto_sent through the transient subdomain; deadline_at += 1h, status stays pending"). State restored. |
| Test-send via trial `<slug>.send.aifollowups.com` | N/A | — | Superseded by verified DKIM on `startclaw.ai` (2026-05-10). The transient subdomain is auto-revoked on flip-to-verified (`transient_send_active=false`); walking this path now is not possible without rolling DKIM back. |
| Postmark outbound (real email send) | ✓ | 🌐 + 📡 | Walked 2026-05-10. Single draft redirected to `kaonstudio@gmail.com`; at 18:46:00 UTC the deadline cron flipped `pending → auto_sent`, Postmark API returned message ID `4a0ae75a-bd7c-4981-b5ec-155a346ef34f`, persisted to `email_send_logs.provider_message_id`. Gmail-side image-prefetch fired the open webhook within ~20 s — log status advanced `sent → opened` confirming the webhook handler + state machine work end-to-end. From: address resolved to the verified `startclaw.ai` domain. |
| Postmark inbound webhook | ✓ | 🌐 + 📡 | **R2 walked 2026-05-08**: synthetic Postmark inbound POST → 200 → `replies` row created with full body + threaded to seed `email_send_logs` via `In-Reply-To`. Basic-auth verified (POSTMARK_INBOUND_USER + PASS). |
| Postmark inbound webhook signature rejection | ✓ | 📡 | **Walked 2026-05-11**: probed `/api/webhooks/inbound` with (a) no auth header → `HTTP 401 {"ok":false,"reason":"unauthorized"}`, (b) wrong basic-auth → `HTTP 401`, (c) correct `POSTMARK_INBOUND_USER:POSTMARK_INBOUND_PASS` → `HTTP 200`. The dev-time `invalid_payload_shape` echo on correct auth confirms the auth gate is hit before payload validation. Per [reply-handling/inbound-webhook.controller.ts](services/api/src/modules/reply-handling/inbound-webhook.controller.ts), Postmark inbound webhooks rely on HTTP basic-auth (not HMAC — Postmark inbound uses Basic Auth, deliverability uses HMAC). |
| Tone classification → auto-pause negative | ✓ | 🌐 + 📡 | **R2 walked 2026-05-08**: ~10s after webhook, async tone analyzer flipped `replies.tone='negative'` + `state='analysed'`; intent classified as `unsubscribe`; `tracked_users.negatively_replied_at` populated (the auto-pause marker). Live verified on `e2e-user-…@example.com`. |
| Reply route to client's reply-to | ✓ | 🌐 + 📡 | Walked 2026-05-11 end-to-end TWICE — synthetic webhook + real-world Gmail reply. (a) Outbound to `kaonstudio@gmail.com` carries `Reply-To: bda2ee7a…+<projectId>@inbound.postmarkapp.com` (verified in raw Postmark message dump). (b) Real Gmail reply at 19:48:59 UTC hit Postmark inbound stream → Postmark POSTed to `/api/webhooks/inbound` via the Cloudflare tunnel from IP `<server-ip>`. (c) Reply row `7c0e5a16-…` persisted, threaded to draft `373d680c-…` via In-Reply-To (after fixing the `@mtasv.net` stripping bug — see Bug log 2026-05-11). (d) `ReplyCopilotAnalyserService` classified intent=`meeting_request` tone=`positive`. (e) `ReplyForwarderService` delivered the forward (`fe4b9e56-…`) to `smtp.google.com` for `konstantin@crm.deal` (250 OK, Subject: `[Reply from kaonstudio@gmail.com] Re: Esme, your assistant is ready to go`). Full real-world chain closes the loop. |

## Audiences + Sequences engine (△ partial — UI for audience CRUD and manual enrollment is intentionally missing)
Tests: `services/api/src/modules/audiences/{audiences.controller,audiences.service,audience-recount.processor}.spec.ts`, `services/api/src/modules/sequences/{sequences.controller,sequences.service,sequence-tick.processor,sequence-enrollment.service}.spec.ts`, `services/api/src/modules/trigger-rules/{trigger-rules.controller,trigger-rules.service,dry-run-count}.spec.ts`, `services/api/src/modules/trigger-rules/dsl/compile-predicate.spec.ts`, `apps/web/src/routes/projects/sequences.test.tsx`, `apps/web/src/components/{audience-chip,trigger-rules-section}.test.tsx`, `apps/web/src/components/chat/...` write-tool tests (`af-create-sequence`, `af-pause-sequence`, `af-resume-sequence`, `af-enroll-user-in-sequence`, `af-save-audience`, `af-pause-audience`, etc.).

| Surface | e2e? | Method | Notes |
|---|---|---|---|
| Audience CRUD via UI | ❌ | 🔧 | **Confirmed missing** — no audience create/edit/delete UI exists in the frontend. No `<AudienceForm>` component, no `createAudience` client function. Audiences are only manipulable via SQL, the predicate-DSL backend endpoints, or the chat tools (`af_create_audience` etc.). UX gap to file alongside the per-user-drawer one. |
| Audience predicate DSL parse + compile | 🧪 | — | Unit tests cover Zod schema + `compilePredicate` |
| Audience recount cron (15 min) | ✓ | 📡 | **Walked 2026-05-11 (T1.1)**: the processor selects audiences by `cachedAt=NULL` (not `cachedCount=NULL`) — earlier confusion about why the seeded `cachedCount` wasn't being filled traced to that. Setting an audience's `cached_at=NULL` schedules a recount on the next tick; observed `cached_count` populated within one tick window. |
| Audiences list endpoint shape | ✓ | 📡 + 🌐 | Returns the 3 seeded |
| Sequence list shape | ✓ | 📡 + 🌐 | Fixed mid-session (`steps` + `enrollmentCount`) |
| Sequence detail (with steps + enrolment counts) | ✓ | 🌐 | Walked 2026-05-07 + 2026-05-08: side panel renders 2 steps with "Send immediately" / "Send after 2d", "3 enrolled" counter, Active pill, Pause sequence button. The R1 fix for null `templateId.slice()` was uncovered here. |
| Sequence wizard (create) | ✓ | 🌐 | Walked end-to-end 2026-05-07 with 3-step wizard (name + audience → template pick → delays); cleanly created `e2e-test-sequence-…`. Validation blocks empty name. Cleanup orphan removed via SQL. |
| Sequence activate / pause / resume | ✓ | 🌐 + 📡 | Walked 2026-05-08: Pause sequence button → confirmation dialog ("Pause" / "Cancel") → confirm → `POST /sequences/:id/pause → 204` → DB `active → paused`. Resume sequence button on the now-paused seq → confirmation → `POST /sequences/:id/resume → 204` → DB `paused → active`. Round-trip clean. |
| Sequence enrollment (manual + via trigger rules) | ❌ | — | `af_enroll_user_in_sequence` chat tool; trigger-engine audience composition. UI exposes no manual-enrollment affordance currently — surfaced only via chat tools. |
| Sequence-tick cron (5 min) | ✓ | 📡 | **Walked 2026-05-11 (T1.3 + step-advancement)**: repeatable BullMQ job `bull:sequence-tick:repeat:c1f43e2…` registered for `*/5 * * * *` UTC. Live API logs show `SequenceTickProcessor` ticking every 5 min over 3 active projects. **Step advancement verified live** by re-activating enrollment `dcc8cbe1` (activation_nudge, 2 steps: 0h + 48h), pushing a manual sequence-tick job into BullMQ: orchestrator returned `'persisted'`, processor advanced `current_step` 0→1 and bumped `next_send_at` by exactly `step[1].delay_hours=48h`. New draft `3dc8be73` generated with correct `sequence_step_id=bea2e505` (step pos 0). Enrollment restored to terminal state post-test. |
| Convert trigger rule → sequence affordance (`0e715ec`) | ✓ | 🌐 | Walked 2026-05-08: per-row `sequence` link on Settings → Targeting trigger rules expands an inline "Convert to a multi-touch sequence" form with STEP COUNT + HOURS BETWEEN inputs. Submit path not exercised (would create real sequence rows). |

## Compliance + Auth + Infra (✓ covered for crypto/MCP/metering; ○ Stripe webhook intentionally out of MVP)
Tests: `services/api/src/common/crypto/crypto.service.spec.ts`, `services/api/src/modules/email-sending/unsubscribe/unsubscribe-token.service.spec.ts`, `services/api/src/modules/api-keys/{api-keys.e2e,api-key.service,mcp-keys.e2e}.spec.ts`, `services/api/src/modules/api-keys/crypto/api-key-generator.spec.ts`, `services/api/src/modules/mcp-loopback/*.spec.ts` (8 specs incl. controller, service, rate-limit, key-auth guard, pii-mask, resources registry, e2e), `services/api/src/modules/metering/{monthly-usage.service,monthly-usage.processor,monthly-usage.e2e}.spec.ts`, `services/api/src/modules/auth/auth.{e2e,service}.spec.ts`, `services/api/src/guard-coverage.e2e-spec.ts`, `services/api/src/main.e2e-spec.ts`.

| Surface | e2e? | Method | Notes |
|---|---|---|---|
| RFC 8058 one-click unsubscribe POST handler | ✓ | 📡 | Walked 2026-05-10 (see also `/unsubscribe/:token` row above). HMAC token signed locally with `UNSUBSCRIBE_HMAC_SECRET`, POSTed to `/api/unsubscribe/:token`, 200 `{ok:true, suppressed:true}`, suppression row created with `source='one_click'` + `reason='unsubscribed via list-unsubscribe-post'`. Compliance invariant satisfied. |
| AES-256 SMTP creds at rest | 🧪 | — | Crypto unit tests; no live UI for SMTP creds in MVP |
| Founder JWT issuance + refresh | ✓ | 🔧 | Implicit through every request this session |
| CORS allowlist (tunnel + frontend) | ✓ | 📡 | Verified via curl + browser fetches |
| API key (ingest auth) | ✓ | 🌐 + 📡 | Walked in ingest pass: issued via `POST /api-keys` → 201 with plaintext `sk_…`; used as `Authorization: Bearer sk_…` against `/v1/users` + `/v1/events` (both 202); revoked via DELETE → 204. |
| MCP loopback | ✓ | 📡 | Walked 2026-05-10: issued an MCP key (`POST /api/projects/:id/mcp-keys` → 201 with `AF_MCP_…` plaintext), POSTed to `/api/internal/mcp/tools/af_get_metrics` with `Authorization: Bearer AF_MCP_…` → 400 with field-level validation errors (Required: `from`, `to`). Confirms: route alive, MCP-key auth working, request DTO validation working. Cleanup: revoked key. Full happy-path tool-call response not exercised (would require valid args for each registered tool). |
| Metering (token + cost persistence) | ✓ | 📡 | **Walked 2026-05-11 (T1.2)**: `bumpUsage` lands per-turn rows; monthly aggregation cron observed firing and rolling per-turn metering into the monthly bucket. |
| Stripe webhook listener | ~ | 🔧 | Listener running, forwards to `/api/billing/webhook`; not in MVP scope |

## Chat infrastructure (△ partial — orchestration + budget + write tools covered; live SSE streaming + Cmd+K + page-context indicator are not)
Tests: `services/api/src/modules/chat/{chat.controller,chat.controller.e2e,chat.orchestrator,chat.session.service,chat.session.service.summarizer,chat.summarizer.processor,chat.prompt-cache,chat.budget.service,chat.write-tools.e2e,chat.lifecycle.e2e,chat.sse-events,cost-tracker,transcribe.service,tool-definitions}.spec.ts`, `services/api/src/modules/chat/confirmation/redis-confirmation-store.spec.ts`, `services/api/src/modules/chat/model-router/chat-model-router.service.spec.ts`, `services/api/src/modules/chat/tools/__tests__/*` (15 tool specs), `apps/web/src/components/chat/{ChatSlideOver,MessageInput,ConfirmationBanner,ToolCallCard,ToolCallCard-preview-routing}.test.tsx`, `apps/web/src/hooks/{useCmdK,useChatStream}.test.ts`, `apps/web/src/lib/chat-context.test.tsx`.

| Behavior | e2e? | Method | Notes |
|---|---|---|---|
| `tool_use` → `tool_result` loop | ✓ | 🔧 | Many turns this session |
| Confirmation banner for destructive tools | ✓ | 🌐 | Walked 2026-05-10: opened chat with Cmd+K, sent "Pause user {id}" → agent called `af_pause_user` → confirmation banner appeared with text "I'm about to af_pause_user with args {…}" + Confirm/Cancel buttons. Full destructive-action protection path verified end-to-end (the agent doesn't fire the destructive call until the founder confirms). |
| Cap exceeded (`cap_exceeded`) banner | ✓ | 🧪 | **Verified 2026-05-11 via tests (T1.6)**: `ChatBudgetService` throws `HttpException(429)` with `code: 'cap_exceeded'` (chat.budget.service.ts:31); `useChatStream.ts:350-351` catches 429 and sets `error.code='cap_exceeded'`; `ChatSlideOver.tsx:144,184-189` renders the mustard `role="alert"` banner with copy *"Monthly chat budget reached — comes back next month."* 22/22 unit tests pass across both layers. Live trigger would need budget exhaustion. |
| New-chat button creates fresh session | ~ | 🔧 | Used once mid-session |
| Chat session 24 h reuse window | 🧪 | — | Unit test; not boundary-tested live |
| Cacheable system prompt prefix (≥30 % cache hit on turn 2) | 🧪 | — | Asserted via byte-stability test; live ratio not measured |
| Model promote Haiku → Sonnet on write tools | ✓ | 🔧 | Banner displayed; dedup added this session |
| Page-context indicator | ✓ | 🔧 | "CONTEXT: SETTINGS" pill seen in screenshots |

## Event ingestion (public-facing API) (✓ covered)
Tests: `services/api/src/modules/ingest/{ingest-v1.e2e,ingest.service,ingest.processor}.spec.ts`, `services/api/src/modules/ingest/guards/api-key.guard.spec.ts`, `services/api/src/modules/tracked-users/{tracked-users.controller,tracked-users.service,tracked-users.e2e}.spec.ts`, `services/api/src/modules/lifecycle/{lifecycle.service,lifecycle.scheduler,lifecycle-sweeper.processor}.spec.ts`, `services/api/src/modules/key-actions/{key-actions.service,key-actions.e2e,suggest-key-actions}.spec.ts`, `services/api/src/modules/api-keys/api-keys.e2e-spec.ts`, `packages/sdk/src/__tests__/{users,events,client,errors,webhooks}.test.ts`.

| Surface | e2e? | Method | Notes |
|---|---|---|---|
| `POST /v1/users` (client backend creates a user) | ✓ | 🌐 + 📡 | 202 `{accepted: true}`; tracked_users row landed within 3 s after queue tick. API-key auth via `Authorization: Bearer sk_…`. Cookie not required. |
| `POST /v1/events` (client backend posts an event) | ✓ | 🌐 + 📡 | 202 `{accepted: true}`; events row landed with full `properties` JSON intact. |
| Lifecycle stage transitions | ✓ | 🌐 + 📡 | Confirmed live: `first_integration_connected` event flipped a brand-new tracked_user from default → `activated` because that name is a configured key-action. Real-time, not deferred to a cron. |
| `POST /api/projects/:id/api-keys` (founder) | ✓ | 🌐 + 📡 | 201 with `{id, plaintext, last4, name, keyType, scopes, createdAt, status}`. Plaintext shown once on create. |
| `DELETE /api/projects/:id/api-keys/:id` (revoke) | ✓ | 🌐 + 📡 | 204; subsequent /v1 calls with the revoked key would 401 (not re-tested). |
| Trait → canonical plan-field mapping | ✓ | 📡 | **Walked live 2026-05-11 (T1.5)**: the canonical mapping is **event-driven, not identify-trait-driven** — earlier "by design vs bug TBD" question is resolved as **by design**. `subscription_changed` event with `{to: 'pro', interval: 'yearly', mrr: 30000}` populates `plan_name='pro'`, `plan_interval='yearly'`, `plan_mrr=30000`, `plan_changed_at` (verified via direct BullMQ injection against the live ingest queue). `subscription_cancelled` clears all three columns plus bumps `plan_changed_at` — snapshot semantics enforced so the LLM prompt never sees stale plan data. `interval` validator only accepts `monthly|yearly|lifetime`; arbitrary client strings coerce to NULL. Audience predicate filters against the canonical columns work end-to-end when the client emits subscription events. |

---

## Headline gaps remaining

After the reply-route walk on 2026-05-11 and the cron/cohort walks T1.1–T1.7 + T2.1–T2.4 (same date), the full send-and-reply lifecycle and the cohort-plan rollout are closed end-to-end. Remaining gaps are all intentional deferments:

**Intentional deferments / power-user surfaces** — 2 rows:
- Audience CRUD UI (chat tools cover; not built)
- Sequence enrollment via UI (auto-attached cadences + chat tools cover the autonomous flow)

**Marked N/A** — 1 row:
- Test-send via trial subdomain — superseded by verified DKIM; trial subdomain auto-revoked.

**Resolved this session (2026-05-11):**
- `~` Audience recount cron → ✓ (T1.1: tick selects by `cached_at=NULL`, not `cached_count=NULL`)
- `~` Metering monthly aggregation → ✓ (T1.2)
- `~` Sequence-tick cron → ✓ (T1.3: repeatable job alive, exit-on-reply branch fires)
- `~` Templates set-default → ✓ (T1.4: happy path + idempotency + cross-project guard, AgentAction emitted)
- `❌` Trait → canonical plan-field mapping → ✓ (T1.5: event-driven; **resolved as by-design**, not a bug)
- `❌` Cap-exceeded `cap_exceeded` banner → ✓ via tests (T1.6: 22/22 tests cover the 429 → mustard banner contract)
- `~` Pre-generate cron cost cap → ✓ via tests (T1.7: $0.10/batch enforced, failure AgentAction emitted)
- New ✓: Cohort cleanup cron (T2.1)
- New ✓: Strategy-comparison admin page (T2.2)
- New ✓: Phase 4a cohort hallucination-log denormalization (T2.3)
- New ✓: Sending-tab draft-generation strategy radio (T2.4)

**Newly discovered bugs that need work** (logged in Bug log, not blocking the matrix walks):
- ~~REQ-101 hallucination log only half-populated for auto_sent drafts~~ — **fixed 2026-05-11**: migration `20260511_req101_per_user_hallucination_log` adds `drafts.prompt JSONB` + `drafts.retrieved_chunks JSONB`; `DraftOrchestrator` persists them at generation; `SendOrchestrator` default-context falls back to them. Verified live: per-user-mode `email_send_logs` row carries full prompt + 5-chunk retrieval + reasoning + confidence.

**Architectural change shipped this session (2026-05-11):**
- Reply-To aliasing through Postmark inbound + `ReplyForwarderService` — outbound emails now carry the inbound alias as Reply-To so the AI observes replies (tone classification + auto-pause); a fire-and-forget forwarder delivers each reply to the founder's `settings.replyTo` so they read it in their inbox. Closes the "webhook is wired but unreachable from normal reply flow" latent bug.
- Custom From local-part (`Setting.fromLocalPart`) — onboarding + settings UI lets the founder pick the sender prefix (e.g. `kaon`, `team`, `support`) instead of hardcoded `hello`. RFC-5321-valid local-part validation. Default 'hello' preserves prior behavior. Verified live: outbound `From: kaon@startclaw.ai` after PATCH.
- Project avatar in email footer (`Setting.avatarData` BYTEA + `Setting.avatarMimeType` + `Setting.avatarUpdatedAt`) — multipart upload at `POST /projects/:id/settings/avatar` (sharp resizes to 200×200 PNG), public read at `GET /projects/:id/avatar` (cache-busted via `?v=<ts>`, served with ETag + 15min Cache-Control). MJML footer composer now renders a circular `<mj-image>` above the brand line when `footer.avatarUrl` is supplied. Skipped silently when no avatar. Verified live in outbound email body.

Everything else in the matrix is now ✓ (live e2e), ~ (live render confirmed but not all sub-paths), or 🧪 (covered by the 1582 unit/integration tests).

---

## Bug fixes shipped this session (for context)

These were uncovered while testing the surfaces marked ✓ above:

- **Chat persistence**: assistant turns + tool_result wrapper turns now persist; defensive scan strips orphan `tool_use` blocks on rebuild so legacy sessions don't 400.
- **CTA component editing**: `c-{id}` moved from `<mj-section>` to `<mj-button>`; outer-paint skipped for cta type; `align="center"`; `body_with_drop_cap` etc. patched across all paragraphs (8 KB window, replace-all).
- **Tool DTO Zod → JSON Schema extraction**: `describeField` now recursively handles `ZodObject`, `ZodArray`, `ZodRecord`, `ZodUnion`, `ZodLiteral`, `ZodTuple`, `ZodNullable` so chat agents stop sending stringified-JSON for nested fields.
- **Sonnet 4.7 model ID 404**: default in env schema flipped to `claude-sonnet-4-6`.
- **Brand profile auto-recovery**: pre-gen enqueued when `capturedVersion === 1` OR project has zero templates.
- **Sequences list endpoint**: includes `steps` + flattens `_count.enrollments → enrollmentCount` (was crashing the page on `seq.steps.length`).
- **Env alignment for tunnel-everywhere**: `apps/web/.env.local` `VITE_API_URL` → `https://aifollowups.kaonstudio.uk/api`; Vite's existing `/api/*` proxy carries the api side; CORS already allows the tunnel host.
- **`tracked-users` `audienceId` filter 400** → fixed: DTO `@IsUUID @IsOptional`; `AudiencesModule` imported into `TrackedUsersModule`; service uses `AudiencesService.applyAudienceToWhere` to compose the predicate where; spec mocks added. 1582/1582 api tests pass.
- **Auto-pilot banner lying on `/projects/queue`**: hardcoded "Auto-pilot is on" regardless of project state. Now reads `getSettings().autoSendEnabled` and renders three states (loading / on / off-with-guidance).
- **Sequence detail panel crash**: `SequenceStepList` called `.slice()` on null `templateId`. Null-guarded with "No template" fallback; `SequenceStep.templateId` type now correctly `string | null`.

---

# Manual test recipes

Each recipe targets one of the gaps listed above. They're written so you can run them yourself in the browser without spinning up a script. Mark each gap ✓ in the matrix above when its recipe completes successfully; log any new bug into the "Bug log" section at the bottom.

## R1. Per-draft action dialogs (Approve / Skip confirmation) (△ partial)
Test: `apps/web/src/routes/projects/queue.test.tsx` covers the dropdown items, but the full "open dropdown → click Skip → cancel-then-confirm → row moves to Skipped tab on reload" browser-level interaction has no automated test.

**Goal:** verify that the per-row 3-dot `···` menu on `/projects/queue` opens a dropdown with Approve + Skip, that each opens a confirmation dialog, and that submission flips the draft's status server-side.

**Prerequisites:**
- DKIM is unverified on `startclaw.ai` → drafts will defer instead of actually sending. Confirm at `/projects/settings` → Sending → "Verification Failed". This recipe is only safe to run while DKIM is unverified; if DKIM is verified, **Approve will trigger a real send**.
- 15 pending drafts in the queue (already seeded).

**Steps:**
1. Open `https://aifollowups.kaonstudio.uk/projects/queue`. Pick any pending row (recommended: a generic test-data row, e.g. one whose subject mentions "Treva" or "Yulia" — these are seeded fake users, not real recipients).
2. Click the `···` button at the right edge of that row. A dropdown appears.
3. Verify both **Approve** and **Skip** are present in the menu. Note any other actions you see (Edit / Postpone / Send now).
4. Click **Skip**. A confirmation dialog should appear with a reason input or a fixed copy.
5. Cancel the dialog. Confirm the draft remains in Pending tab with no status change.
6. Re-open the menu, click **Skip** again, this time confirm. Verify the draft moves from Pending tab → Skipped tab. The Pending count drops by 1.
7. (Optional) On a different row, click **Approve**. Confirmation dialog should appear. Cancel — do NOT confirm; even with DKIM unverified, the draft would flip to Approved status and the deadline-cron's defer logic would kick in (we don't need to exercise that here).

**What to flag:**
- Menu items missing or grayed out.
- Confirmation dialog uses a native `confirm()` (it should use the project's custom Dialog primitive).
- Skip happens without confirmation (one-click destructive).
- After Skip, the draft is still visible in Pending tab on reload.

**DB verification (optional):**
```bash
docker compose exec -T postgres psql -U ai_revenue_manager -d ai_revenue_manager_db \
  -c "SELECT id, subject, status, updated_at FROM drafts WHERE project_id = '0f81b757-c121-452c-a4a6-3d2662675f49' ORDER BY updated_at DESC LIMIT 5;"
```

---

## R2. Reply handling — synthetic Postmark inbound (✓ covered)
Test: `services/api/src/modules/reply-handling/inbound-webhook.controller.int-spec.ts` exercises the controller with auth + payload. `reply.service.spec.ts` covers the `@mtasv.net` Message-Id suffix stripping, `tone-analyser.service.spec.ts` covers tone classification, `reply-forwarder.service.spec.ts` covers the forward. Live end-to-end chain (real Postmark traffic → SMTP) is not automated.

**Goal:** simulate an inbound Postmark webhook payload, verify (a) a `replies` row lands in the DB, (b) the tone classifier runs and tags it, (c) negative tone auto-pauses further sends to that user.

**Prerequisites:**
- A `tracked_users` row exists for whoever the synthetic reply is "from". Either reuse the e2e test user from pass 5 (`e2e-user-…@example.com` if it's still in the DB) or post a fresh one via `/v1/users`.
- The reply-handling controller's path: `grep -rn "PostmarkInbound\|@Post.*inbound\|reply-handling" services/api/src/modules/reply-handling/*.controller.ts`. Confirm the actual route — it's likely `POST /api/webhooks/postmark/inbound` or similar.
- Postmark inbound webhooks are signed; in dev, signature verification might be bypassed via env. Check `services/api/src/modules/reply-handling/*.service.ts` for the verifier and whether it has a dev-mode toggle. If not, we may need to issue a `--dangerously-skip-signature` flag or post directly to a test handler.

**Steps:**
1. Find the inbound endpoint and the expected payload shape (Postmark inbound JSON has `From`, `To`, `Subject`, `TextBody`, `HtmlBody`, `MessageStream`, etc.).
2. Construct a payload representing a negative-tone reply from the synthetic user. Example:
   ```json
   {
     "From": "e2e-user-1778176559366@example.com",
     "To": "support@startclaw.ai",
     "Subject": "Re: Welcome",
     "TextBody": "Stop emailing me. This is unwanted spam.",
     "MessageStream": "inbound"
   }
   ```
3. POST it: `curl -X POST https://aifollowups.kaonstudio.uk/api/webhooks/postmark/inbound -H 'Content-Type: application/json' -d @payload.json`.
4. Wait ~5 s for the queue worker to classify tone.
5. Verify in DB:
   - `SELECT id, from_email, tone, lifecycle_action, created_at FROM replies WHERE project_id = '0f81b757-c121-452c-a4a6-3d2662675f49' ORDER BY created_at DESC LIMIT 3;` — one new row, `tone` should be classified.
   - `SELECT id, external_user_id, lifecycle_stage, suppressed, suppression_reason FROM tracked_users WHERE external_user_id = 'e2e-user-1778176559366';` — if tone was negative, the user should have `suppressed = true` and a reason.
   - Optionally check `suppressions` table: `SELECT * FROM suppressions WHERE project_id = '0f81b757-c121-452c-a4a6-3d2662675f49' ORDER BY created_at DESC LIMIT 5;`
6. Reload `https://aifollowups.kaonstudio.uk/projects/replies`. The new reply should appear with tone badge.
7. Click into it — `/projects/replies/:id` should show the transcript.

**What to flag:**
- 401 on the webhook endpoint (signature check rejecting our synthetic call → look for dev-mode bypass).
- Tone classifier doesn't run / the `tone` column stays null after >10 s.
- Negative tone but user is NOT auto-paused.
- `/projects/replies/:id` 404s or blanks.

---

## R3. First-run onboarding create-flow (○ not covered)
Steps 1, 2, 3 have Vitest route tests (`apps/web/src/routes/onboarding/step-{1,2,3}-*.test.tsx`). Steps 4 (connect/API key) and 5 (review/finalize) have no test files. The cross-step "create project → land in wizard → walk all 5 → finalize → land on dashboard" journey has no automation.

**Goal:** walk a brand-new project creation through all 5 onboarding steps to verify the founder's first-time journey is intact end-to-end.

**Prerequisites:**
- This will create a real project row in the DB. Plan to delete it after via SQL.
- Don't use this recipe to test KB ingestion against real URLs unless you want the embedding cost.

**Steps:**
1. Open `https://aifollowups.kaonstudio.uk/projects`. Click **+ Create project**.
2. Modal opens with NAME + TIMEZONE. Enter a recognizable name (e.g. `e2e-onboarding-{timestamp}`); pick a timezone. Click **Create project**.
3. Verify URL changes — likely to `/onboarding/project` or directly to `/projects/<id>` if the modal-create skips the wizard. Note which.
4. If you land in `/onboarding/project`: walk through every step. Each step should:
   - Show the step counter (`STEP 0X / 05`).
   - Have a "Save & continue →" button.
   - On submit, advance to the next step's URL.
5. **Step 1 (project)**: name, homepage URL, timezone. Click Save & continue.
6. **Step 2 (kb)**: skip or upload a small file. Click Save & continue.
7. **Step 3 (email-domain)**: enter `e2e-test.example` (a fake domain); click Save & continue. The wizard should advance to a DNS-records sub-screen. Don't actually verify DKIM — that's a separate recipe.
8. **Step 4 (connect)**: copy the API key once shown. The page should read "✓ Signup verified" only after a real signup event lands; if you're testing without one, leave it pending.
9. **Step 5 (review)**: review pre-applied defaults. Click "Save and head to dashboard".
10. Verify the new project appears in the picker with the right name + status.

**Cleanup:**
```sql
-- Replace <id> with the new project's id (visible at /projects)
DELETE FROM projects WHERE name LIKE 'e2e-onboarding-%' RETURNING id, name;
-- Cascades: deletes settings, audiences, sequences, drafts, etc. for that project.
```

**What to flag:**
- Any step that errors out, blocks on missing fields it shouldn't, or accepts invalid input.
- Step 4 API key not shown plaintext on the first issue (it should be — once-only display).
- Step 5 saves with autopilot-OFF when the spec says it should default ON for the new project.

---

## R4. Per-user drawer / profile — confirmed missing UX (△ partial — drawer was shipped 2026-05-08)
Test: `apps/web/src/routes/projects/users.test.tsx` covers the list; the recipe's gap is now closed in product (`UserProfileDrawer` ships) but the click-open-drawer interaction itself has no automated test.

**Goal:** confirm or deny that clicking a user row on `/projects/users` does nothing, and decide whether to file a feature ticket or find the hidden affordance.

**Prerequisites:** none.

**Steps:**
1. Open `https://aifollowups.kaonstudio.uk/projects/users`.
2. Click anywhere on a user row. Note: nothing happens (per the e2e pass 7 finding).
3. Right-click. Inspect the row's DOM in DevTools. Verify:
   - It's a `<div>` with no `onClick` handler.
   - There's no nested `<a>` or `<button>` with a profile link.
   - Compare against `/api/projects/0f81b757-c121-452c-a4a6-3d2662675f49/tracked-users/<some-tracked-user-id>/profile` — the route exists and returns `TrackedUserProfile`. Run that curl manually if needed:
     ```bash
     curl -s --cookie-jar /dev/null \
       https://aifollowups.kaonstudio.uk/api/projects/0f81b757-c121-452c-a4a6-3d2662675f49/tracked-users/<id>/profile
     ```
     (You'll need a valid auth cookie — easiest to do via Network panel after navigating in Comet.)
4. Decide: file a ticket to wire row-click → drawer/page, or find a different affordance (e.g. a `···` menu we missed).

**What to flag:**
- If a `···` or other affordance does exist on hover, document the actual UX so we can update the matrix.
- Confirm that the API endpoint returns the expected shape so the UI work is purely frontend.

---

## R5. DKIM verification end-to-end (△ partial — controller/service tested; live DNS poll cannot be automated)
Tests: `services/api/src/modules/email-domains/{email-domain.controller,email-domain.service,onboarding.e2e}.spec.ts`, `services/api/src/modules/email-domains/clients/{postmark-domains.client,postmark-signatures.client,postmark-api.client}.spec.ts`, `apps/web/src/routes/onboarding/step-3/{screen-trial,screen-dns,sender-identity-card}.test.tsx`. The full "submit → wait for DNS → flip verified → enable autopilot" loop depends on real DNS and is intentionally not automated.

**Goal:** verify that DKIM record submission → DNS poll → verified flag → autopilot enable works on a real domain.

**Prerequisites:** A real domain you control with DNS access. **Do not run on a live customer domain.**

**Skipped in 2026-05-07 audit** — out of scope without a domain. This recipe is a placeholder for when one becomes available.

**Steps (sketch):**
1. From `/projects/settings` → Sending, enter your domain.
2. Copy the DKIM TXT + CNAME values. Add them to your DNS provider.
3. Wait ≤5 minutes; the front-end polls every 30 s.
4. When `dkimVerified` flips to `true`, the trial subdomain should auto-revoke (`transientSendActive=false`) and the auto-send toggle becomes enabled.
5. Approve a draft and let it auto-send through the now-verified domain.

---

# Bug log (this session)

| Date | Severity | Surface | Description | Resolution |
|---|---|---|---|---|
| 2026-05-07 | HIGH | `/projects/sequences` list | `seq.steps.length` undefined → crash | api list now includes `steps[]` + `enrollmentCount` |
| 2026-05-07 | HIGH | `/projects/users` audience filter | API 400 on `audienceId` query param | DTO field added; service plumbed via `AudiencesService.applyAudienceToWhere` |
| 2026-05-07 | MEDIUM | `/projects/queue` banner | Hardcoded "Auto-pilot is on" regardless of state | Now reads `getSettings().autoSendEnabled` and renders 3 states |
| 2026-05-07 | HIGH | `/projects/sequences` detail panel | Crash on null `templateId.slice()` | `SequenceStepList` null-guarded; type now `string \| null` |
| 2026-05-07 | LOW | `/projects/sequences` list | No delete/edit affordance for `draft`-status sequences | not yet fixed — feature gap |
| 2026-05-07 | LOW | `/projects/users` rows | Click does nothing despite profile API route existing | **fixed 2026-05-08**: `<UserProfileDrawer>` shipped (R4) |
| 2026-05-07 | LOW | Trait → canonical plan mapping | `traits.plan/mrr` don't populate `plan_name`/`plan_mrr` columns | by design? — flag for product review |
| 2026-05-07 | DOC | `apps/web/CLAUDE.md` | MCP keys + Claude activity timeline undocumented | not yet fixed — doc gap |
| 2026-05-08 | HIGH | `/projects/queue` Approve action | Fired API on one click — no confirmation dialog. Founder could accidentally approve (and thus auto-send) a draft. | **fixed**: new confirmation Dialog mirroring Skip's pattern; menu item now sets `approveOpen=true` instead of calling the api directly. Test updated. |
| 2026-05-08 | MEDIUM | `/projects/queue` Postponed drafts invisible | Tabs surfaced only Pending / Auto-sent / Approved / Skipped, but `DraftStatus` enum has 9 values. Postponed drafts were stranded — accessible only via SQL. | **fixed**: added Postponed tab. **Follow-up gap**: `edited`, `escalated`, `expired`, `pending_reply` statuses are still unsurfaced. Edited (hand-edited drafts awaiting send) and Escalated (engine-flagged for founder review) probably warrant tabs of their own; expired + pending_reply could be merged into Pending or Skipped depending on UX call. |
| 2026-05-08 | LOW | `/projects/queue` countdown timer ticked on terminal statuses | Every draft card showed a live countdown to `deadline_at`, even for `auto_sent` / `skipped` / `expired` drafts where the deadline is irrelevant. Misleading UX. | **fixed**: `Countdown` is now status-aware. Active states (pending / approved / edited / postponed / escalated) keep the live ticker. Terminal states render a static "Sent / Skipped / Expired Xm ago" label using the relevant timestamp (`sentAt` / `skippedAt` / `updatedAt`). |
| 2026-05-08 | MEDIUM | `/onboarding/kb` Save & continue with empty form silently 400s | KB step has structured fields (Product name, Value proposition, Pricing, Features) — all required by `UpdateProductFactsDto`. Clicking Save & continue with empty form submits to `PATCH /onboarding/product-facts` which validation-rejects with 400. No client-side guard. | **fixed 2026-05-08**: added `formInvalidReason` derived value mirroring DTO's @MinLength(1) on `product_name` + `value_prop`. Button is `disabled` while either is empty; the field-specific reason is set as the button's `title` (hover tooltip) and surfaced via `setError` on submit attempt. 5/5 step-2-kb tests still pass; verified live on a fresh project (button disabled with empty form, tooltip transitions through reasons as fields are filled, no 400 fires). |
| 2026-05-10 | HIGH | "Re-check DNS" button on Settings → Sending was a placeholder | The button rendered with no `onClick` handler — clicking it did literally nothing. Founders who corrected DNS issues had no way to re-trigger verification short of waiting for the next scheduled DKIM-poll tick (interval can be long). | **fixed 2026-05-10**: added `POST /api/projects/:id/email-domain/recheck` endpoint + `requestRecheck()` service method that enqueues an immediate DKIM-poll job. **Bonus fix**: `requestRecheck` resets `verification_failed → pending_dns` before re-enqueueing, otherwise the poll worker short-circuits on terminal status and the button stays a silent no-op once a single recheck failed. Frontend: button now calls the new endpoint then tight-polls `getEmailDomain` for ≤6 × 1.5 s to surface the new state without waiting for the regular 30 s tick. Disabled state honoured (greyed out when already verified or in-flight). |
| 2026-05-10 | HIGH | DNS-record table showed full FQDNs → doubled-suffix mistakes | The Settings → Sending DNS table showed `20260505055411pm._domainkey.startclaw.ai` and `pm-bounces.startclaw.ai` as the hostnames. Most DNS providers (Cloudflare, DigitalOcean, Namecheap, GoDaddy) auto-append the parent domain to the Hostname field — founders copied the full FQDN, pasted it in, and got `20260505055411pm._domainkey.startclaw.ai.startclaw.ai`. Postmark's verifyDkim then failed because the records weren't at the expected hostnames. | **fixed 2026-05-10**: redesigned `DnsRow` to take a `parentDomain` prop. Prefix renders prominently in `text-teal-deep`; the trailing `.<parent>` renders at 60% opacity to signal "implicit". Both the prefix row and the value row are individually click-to-copy with "✓ host copied / ✓ value copied" feedback. The Copy button now copies the host (the most error-prone field) instead of the value. Added a one-line caption above the table: "Most DNS providers add `.<domain>` automatically — paste only the prefix shown to the left of the dot." Matches Postmark/SendGrid/SES dashboard convention. |
| 2026-05-10 | LOW | CNAME row stuck on `pending` after domain verified | Settings → Sending DNS table hardcoded the CNAME row's status to `pending`, while the DKIM TXT row's status was tied to `domain.status === 'verified'`. Once the domain verified overall, the CNAME row still showed PENDING — misleading. Postmark's verifyDkim validates both records atomically, so they should always share status. | **fixed 2026-05-10**: CNAME row now uses the same `domain.status === 'verified' ? 'verified' : 'pending'` expression as the DKIM TXT row. |
| 2026-05-10 | HIGH | REQ-101 hallucination log only half-populated for auto_sent drafts | The MVP contract (CLAUDE.md, REQ-101) requires every sent email's `email_send_logs` row to persist `prompt + retrievals + reasoning + confidence` in the SAME transaction as the `pending → auto_sent` flip. Walked live 2026-05-10 — observed the transactional flip works, but `prompt={}` and `retrieved_chunks=[]` were empty in the persisted row. Root cause: `DraftsDeadlineProcessor` calls `sendOrchestrator.sendDraft(draftId, { targetStatus: 'auto_sent' })` without a `hallucinationContext`, and the `drafts` schema only carries `reasoning` + `confidence` columns — never the prompt or retrieved chunks generated by ai-engine. The orchestrator's default-context fallback fills these with empty literals. | **fixed 2026-05-11**: migration `20260511_req101_per_user_hallucination_log` adds `drafts.prompt JSONB` + `drafts.retrieved_chunks JSONB`. `DraftOrchestrator` captures the structural prompt context + RAG retrievals at generation time. `SendOrchestrator` default-context reads them from the draft row (legacy NULL rows still degrade to `{}` / `[]` — backward compatible). Walked live: per-user-sonnet draft → cron flip → `email_send_logs.prompt` carries full structural context, `retrieved_chunks` has 5 chunks, `llm_reasoning` 452 chars, `confidence_score` 0.85. Pairs with Phase 4a (cohort-side denormalization) to close REQ-101 across all four generation strategies. |
| 2026-05-10 | MEDIUM | Quiet-hours bump for user's own timezone delayed test walks by ~13h | Walking the real-send path required setting the tracked_user's `timezone` to UTC because the seeded user was `Asia/Singapore` and the cron-driven send fell inside Singapore's 22:00–08:00 quiet window. The deadline-cron's quiet-hours combiner correctly bumped `deadline_at` to the next non-quiet boundary (08:00 UTC the next day) — by design, but caused a 13-hour stall for the test. Not a code bug, but flagged here because the seeded users' timezones are scattered worldwide and any e2e walk run between roughly 14:00–22:00 UTC will repeatedly hit this. | **mitigation**: when seeding for a fresh local environment, default tracked_user timezones to UTC so the local walk hits the "no quiet window applies" branch deterministically. Followup: consider a dev-only `SETTINGS.disable_quiet_hours` flag (test-only feature flag) for e2e walks. |
| 2026-05-11 | HIGH | Real-world Postmark replies silently dropped — `@mtasv.net` Message-Id suffix vs bare GUID mismatch | Postmark's `sendEmail` HTTP API returns the bare GUID as the message ID (e.g. `6b4095a1-…`) which we persist on `email_send_logs.provider_message_id`. But the actual `Message-Id` header Postmark stamps on outbound emails at the SMTP layer is `<GUID@mtasv.net>` — so when a recipient's MUA replies, `In-Reply-To` carries the full `<GUID@mtasv.net>` form. `ReplyService.persistReply` was looking up `findByProviderMessageId(GUID@mtasv.net)` and finding nothing → returning `skipped: true, reason: no_project_match`. Every real Postmark inbound reply was silently dropped at the door. Earlier synthetic tests (R2 + first forwarder walk) used hand-crafted In-Reply-To values without the `@mtasv.net` suffix and masked the bug. Caught when walking the real Gmail reply flow on 2026-05-11. | **fixed 2026-05-11**: `ReplyService.persistReply` now splits the In-Reply-To value on `@` and uses only the bare-GUID portion for lookup. Added a regression test (`strips the @<host> suffix Postmark appends to outbound Message-Id headers`). Walked end-to-end with a real Gmail reply: webhook hit from Postmark at `<server-ip>`, Reply row persisted, ReplyCopilotAnalyser fired (intent=meeting_request, tone=positive), ReplyForwarderService delivered the forward to konstantin@crm.deal via Postmark → smtp.google.com (250 OK). |
| 2026-05-11 | ARCH | Reply pipeline was wired but unreachable from real-world replies (Reply-To pointed at founder's address, bypassing Postmark inbound) | Outbound `Reply-To` header was set to `settings.replyTo` directly — meaning recipients replying to autopilot emails went straight to the founder's inbox via normal email routing, never touching Postmark's inbound stream. The inbound webhook was correctly authed and wired, but had nothing to receive from in production. The AI's tone-classification + auto-pause logic could never observe a real reply. | **fixed 2026-05-11**: new `POSTMARK_INBOUND_ADDRESS` env var, `resolveReplyToAlias` helper, and `ReplyForwarderService`. Outbound `Reply-To` now uses the Postmark inbound alias with plus-addressing for project traceability (`<hash>+<projectId>@inbound.postmarkapp.com`). Inbound webhook persists the reply + tone-classifies it, then the forwarder sends a copy to `settings.replyTo` from `replies@<verified-domain>` with the original sender as Reply-To (so founder hitting Reply goes direct to the recipient — REQ-072 boundary). 7 new unit tests for the forwarder, 5 for the alias util, 1 regression for the @mtasv.net stripping. 1594/1594 api tests pass. |
| 2026-05-11 | HIGH | Cross-tenant data leak on `SequencesController.list` + `getDetail` + `enroll` | These three endpoints accepted `:projectId` from the URL and forwarded it straight to the service layer without calling `ProjectsService.getOwned(founderId, projectId)` first. Every other controller in the codebase (templates, settings, drafts, audiences, replies) guards reads with `getOwned`; sequences was a hole. Surfaced via tenant-isolation probe — Founder B (Acme Corp) issued a JWT, hit `GET /api/projects/<StartClaw-id>/sequences`, got 200 with StartClaw's full sequence list including step IDs and timestamps. The `enroll` endpoint similarly would have accepted cross-tenant enrolment if a founder knew a sequenceId from another project. | **fixed 2026-05-11**: added `@CurrentFounder()` + `await this.projectsService.getOwned(founder.id, projectId)` to `list`, `getDetail`, and `enroll` in `sequences.controller.ts`; threaded `ProjectsService` constructor dep; updated `sequences.controller.spec.ts` to inject the new dependency and assert `getOwned` is called with the founder/project pair. Re-probe: all 13 cross-tenant endpoints now return 404; Founder A (legitimate owner) still returns 200. Full api test suite 1736/1736 pass + lint clean. **Other controllers double-checked**: drafts/templates/settings/audiences/replies/tracked-users/email-domain/benchmarks all guard correctly. Lesson: any new controller added under `projects/:projectId/<resource>` must call `getOwned` as the first line of every endpoint that touches data. |
| 2026-05-11 | HIGH | `UNSUBSCRIBE_PUBLIC_URL_BASE` was empty → unsubscribe URLs rendered as relative paths in outbound emails (broken in real MUAs) | `unsubscribe-token.service.ts` falls back to empty string when the env var is unset, producing `List-Unsubscribe: </api/unsubscribe/<token>>` (no host). Gmail / Apple Mail / Outlook can't resolve a relative `/api/...` from an email — clicking Unsubscribe does nothing. Caught while wiring the avatar feature (which also depends on this base URL for the public avatar `<img src>`). | **fixed 2026-05-11**: set `UNSUBSCRIBE_PUBLIC_URL_BASE=https://aifollowups.kaonstudio.uk` in `services/api/.env`. Verified: outbound now carries `List-Unsubscribe: <https://aifollowups.kaonstudio.uk/api/unsubscribe/…>` — absolute, MUA-resolvable. Avatar `<img>` similarly resolves against this base. Followup: enforce non-empty `UNSUBSCRIBE_PUBLIC_URL_BASE` in the production Zod refinement (`refine` block in `packages/shared/src/schemas/env.ts`) to prevent silent regressions. |
| 2026-05-08 | MEDIUM | `/projects/sequences` unreachable from sidebar | Sidebar nav had `[Queue, Replies, Users, Analytics]` only. Sequences route existed but had no nav entry — only discoverable via the per-row `sequence` link in Settings → Targeting (which expands an inline form, doesn't navigate). | **fixed 2026-05-08**: added `Sequences` to the `OPERATIONAL_ITEMS` array in `dashboard-layout.tsx`. Sidebar now `[Queue, Replies, Users, Sequences, Analytics]`. Test names + assertions updated for the new count. |
| 2026-05-08 | PRODUCT | Trigger rules required manual sequence config | Rule-attached sequences existed (Settings → Targeting → "Convert rule to sequence"), but every project shipped with **zero sequences**. Founders had to manually convert each rule to a multi-touch sequence — a config burden that contradicted the "autonomous Revenue Manager" pitch. | **fixed 2026-05-08**: every new project now auto-seeds 10 default Sequences (one per standard rule kind) with sensible per-rule cadences (`default-cadences.ts`). Welcome / churned_reactivation / plan_limit_upsell / renewal_reminder = single-touch; rest are 2–3 step sequences (e.g. onboarding_stall = 3 steps @ 0h / +2d / +4d). Step content stays AI-generated per-fire — the seeded steps carry CADENCE only (`templateId: null`). Founders can override at `/projects/sequences` or via Settings → Targeting; the autonomous default just works without setup. Live-verified on a fresh project: 10 configs + 10 active sequences + correct step counts; idempotent on re-run. 1582/1582 tests pass. |
| 2026-05-08 | UX | Sequences in main sidebar fought autonomous positioning | Sequences was added to `OPERATIONAL_ITEMS` after the auto-attach landed, but with cadences now managed automatically per rule, exposing Sequences alongside daily-operational pages (Queue/Replies/Users) added cognitive load without proportional value. | **fixed 2026-05-08**: removed `Sequences` from the sidebar. `/projects/sequences` route stays as a deeper inspection view, still reachable from Settings → Targeting → cadence link. Tests + assertions updated. |
| 2026-05-08 | UX | "Convert to a multi-touch sequence" copy was misleading post-auto-seed | Per-row affordance in Settings → Targeting still said "Convert rule to sequence" even though every rule now ships with a sequence already attached. The "convert" verb implied a state change that no longer exists. | **fixed 2026-05-08**: renamed inline form heading to "Follow-up cadence", per-row link to "cadence" / "+ cadence" / "↪ ● cadence", aria-labels to "Edit cadence for X" / "Add cadence to X". Founder mental model is now "rule + its cadence", not "rule + maybe-a-sequence". |
| 2026-05-08 | PRODUCT | Analytics was a separate page; Queue lacked performance numbers | Founders had to navigate to `/projects/analytics` to see deliverability/bounce/reply metrics, separate from the queue where they did daily work. No open or click rate surfaced anywhere despite `email_send_logs.status` enum carrying `opened` + `clicked`. No conversion rate at all. | **fixed 2026-05-08**: built consolidated `GET /api/projects/:id/benchmarks?range=mtd\|7d\|30d\|90d` endpoint returning sent / delivered / opened / clicked / bounced / complained / replied counts plus deliverability / bounce / complaint / open / click / reply / conversion rates (with industry-standard tone thresholds + sample-size guards). Conversion rate is per-user with a 7-day attribution window against `key_actions.is_conversion = true`. Built `<BenchmarksStrip />` rendering all of this at the top of `/projects/queue` with a 7d/30d/90d/MTD selector. Removed `Analytics` from the sidebar — route still works as a drill-down. All metrics live live-update on range change; live-verified on StartClaw. 1582/1582 api tests still pass. |
| 2026-05-08 | HIGH | Postmark webhook never advanced `email_send_logs.status` past `'sent'` | The deliverability webhook (`POST /api/webhooks/deliverability`) only handled `HardBounce` / `SpamComplaint` RecordTypes, and even those only wrote to the `suppressions` table — never updating the originating `email_send_logs.status`. `Delivery` / `Open` / `Click` events returned 200 as a no-op. Net effect: every send-log row stayed at `status='sent'` forever. The new `<BenchmarksStrip />` would have shown 0 opens / 0 clicks / 0 deliveries / 0 bounces for any project with real Postmark traffic — wallpaper, not data. | **fixed 2026-05-08**: extended the webhook controller to dispatch on `Delivery` / `Open` / `Click` (engagement events) by calling a new `EmailSendLogRepository.advanceStatusByProviderMessageId()` with strict forward-only ordering (`sent < delivered < opened < clicked` — duplicate replays after a click stay clicked, no regression). The bounce + complaint branches now ALSO advance the send log to `bounced` / `complained` in addition to writing the suppression. End-to-end verified by firing synthetic Postmark webhooks against a real send-log row: `sent → delivered → opened → clicked → (replay Open) clicked → (SubscriptionChange) clicked` — every transition correct. The `<BenchmarksStrip />` now shows non-zero engagement counts. 1582/1582 api tests still pass. |
| 2026-05-08 | MEDIUM | All shadcn primitives (Dropdown, Popover, Dialog, Command, etc.) | Transparent backgrounds + invisible focus states because `tailwind.config.ts` had no semantic tokens (`popover`, `accent`, `destructive`, `muted`, `border`, `ring`, etc.). Every shadcn class referencing these silently produced no CSS. Surfaced first on `/projects/queue` per-row dropdown, then on the Filter-by-trigger dropdown. | **fixed systemically 2026-05-08**: added the full shadcn semantic token set to `tailwind.config.ts` (mapping to existing `--xxx` CSS variables in `globals.css`); bumped `--border` from near-white to a warm-tan (`32 22% 70%`) so dropdown frames render visibly on cream backgrounds. Local queue overrides reverted except for `z-[60]` (still needed because pending pill stacking) and the rust-toned Skip item (project palette > shadcn-derived rust). **Gotcha**: Vite's HMR does NOT pick up `tailwind.config.ts` changes reliably — the Tailwind plugin reads the config once at boot. After editing the config, **restart the Vite dev server** (`just web` or kill-and-rerun) or the new tokens won't compile into the CSS bundle, and you'll see "looks the same" symptoms even though the source is right. |
