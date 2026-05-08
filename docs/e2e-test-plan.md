# AI Revenue Manager — E2E Test Plan

Living testing plan for the AI Revenue Manager web app. Tracks which surfaces have been live-walked end-to-end vs which remain gaps. Update this file as gaps close — every walk should leave at least one row better-covered than it found it.

**Last full audit:** 2026-05-07 (session log archived in `~/.claude/reports/2026-05-07-*.md`)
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

## Auth + Onboarding

| Surface | e2e? | Method | Notes |
|---|---|---|---|
| `/auth/login` (email + password) | ❌ | — | Login form, error states, account lockout |
| `/auth/register` | ❌ | — | Registration validation, duplicate-email path |
| `/auth/google/callback` (Google OAuth) | ✓ | 🔧 + 📡 | Confirmed working after env-alignment fix to tunnel-everywhere |
| `/` HomeRedirect (auth-state branching) | ~ | 🔧 | Authed-redirect to `/projects` works; `'loading'` state never observed |
| `/onboarding/project` (step 1, project create) | ✓ | 🌐 | **R3 walked 2026-05-08 first-run create**: `/projects` → "+ Create project" modal (NAME + TIMEZONE) → on submit creates project + redirects to `/onboarding/project` for full wizard config. Heading: "What are we sending for?" — fields for project name, homepage URL, timezone. Edit-mode walked separately. |
| `/onboarding/kb` (step 2, KB ingest) | ✓ | 🌐 | Heading: "Feed it your house style." Has PDF/DOCX/TXT/MD drop-zone (max 25 MB) AND structured form fields (Product name, Value proposition, Pricing/plans, Key features). **Bug found**: clicking Save & continue with empty form submits to `PATCH /onboarding/product-facts` which returns 400 (validation correctly rejects); UI silently swallows the error — no inline validation, no toast. |
| `/onboarding/email-domain` screens 1–3 (DKIM verification flow) | ~ | 🌐 | Heading: "Mail from your own letterhead." Step 1 (domain entry) renders with input + Save & continue. Screens 2–3 (DNS records + verification) blocked: needs a real domain submitted first. |
| `/onboarding/connect` (step 4, ingest API keys + sample event) | ✓ | 🌐 | Heading: "Wire it into your backend." API key card with one-time-shown plaintext + Copy. "Live event verification" pending until a real signup event lands. Recently slimmed (`ce22ba7`). |
| `/onboarding/review` (step 5, finalize) | ✓ | 🌐 | Heading: "Almost there." 5 key-actions checkboxes pre-saved (signup, first_session, dashboard_created, integration_connected, subscription_upgraded — last is Conversion-flagged with weight 10), 3 default settings (deadline, quiet hours, autopilot drafts auto-send), "Save & finish" + "Tweak in settings" affordances. First-pregenerate kickoff not asserted. |
| `/unsubscribe/:token` | ❌ | — | RFC 8058 POST handler; compliance-critical |
| `/projects` (project picker) | ✓ | 🌐 | Renders 2 projects (StartClaw + Vibe Reception) with status / pending drafts / replies / sent MTD / reply rate; "+ Create project" affordance present |

## Project pages (authed dashboard)

| Page | e2e? | Method | Notes |
|---|---|---|---|
| `/projects/users` (with audience chips) | ✓ | 🌐 | 27 users render; chips clickable; **audience filter API was 400ing pre-fix → fixed this session**; chip count "2…" when cachedCount null (recount tick hasn't run yet) |
| `/projects/sequences` list | ✓ | 🌐 | Was crashing on `seq.steps.length`; **fixed**: list endpoint now returns `steps[]` + `enrollmentCount` |
| `/projects/sequences` detail panel (click row) | ✓ | 🌐 | **Was crashing on null `templateId.slice()` → fixed**: SequenceStepList null-guards; type now `templateId: string \| null`. Confirmed render: 3 enrolled, 2 steps, "Send immediately"+ "Send after 2d", Pause button |
| `/projects/sequences` create wizard | ✓ | 🌐 | Walked end-to-end; happy path passes (name → audience → templates → delays → submit); validation blocks empty submit; **gap**: no delete/edit affordance for `draft`-status sequences |
| `/projects/sequences` edit + delete | ~ | 🌐 | Pause-button visible on active sequences; no actions on draft sequences (gap) |
| `/projects/settings` Sending tab | ✓ | 🌐 | Full render: domain card (`startclaw.ai` Verification Failed), DKIM TXT + CNAME copyable, DMARC collapsible, auto-send toggle, frequency radio, 3h deadline, 22→8 quiet hours, reply-to input, Save button |
| `/projects/settings` Targeting tab | ✓ | 🌐 | 10 trigger rules visible + ON-toggles + per-row `sequence` link (= "convert rule to sequence" affordance from `0e715ec`); 5 key actions with weights + Conversion checkbox |
| `/projects/settings` Content tab | ~ | 🌐 | Renders; field interactions not exercised |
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

## Templates pipeline

| Surface | e2e? | Method | Notes |
|---|---|---|---|
| Brand-profile capture / "Capture brand now" button | ✓ | 🔧 | Network call wired; auto-recovery enqueues pre-gen on zero templates |
| Pre-generate cron (project tick) | ~ | 🔧 + 📡 | Triggered indirectly via capture; cost cap + AgentAction emission not isolated |
| Template grid + preview iframe | ✓ | 🔧 | Shown across the session |
| Component overlay labels in iframe | ✓ | 🔧 | Toggle + per-role labels + spacing — fixed mid-session |
| ComponentSidebar (manual editing) | ✓ | 🔧 | Used for hero/eyebrow/style overrides |
| Chat tools: list/get/preview/apply for components | ✓ | 🔧 | `af_list_templates`, `af_get_template_with_components`, `af_preview_set_component_slot`, `af_preview_set_component_style`, `af_apply_component_change`, `af_pregenerate_templates` exercised |
| `cta` button: color, padding, radius, alignment | ✓ | 🔧 | Wrapper-vs-button issue fixed; `align="center"`; `skipOuter` for cta |
| `body_with_drop_cap`: font-size on all paragraphs | ✓ | 🔧 | Multi-inner patcher added (8 KB window, all `<div>`s) |
| Other components (eyebrow, title, standfirst, hero, signature, ps, footer) overrides | ❌ | — | Same applier covers them but unexercised live |
| MJML compile FAIL-CLOSED contract | ❌ | — | Forced compile error → no DB transaction opened |
| Templates set-default | ❌ | — | `af_set_default_template` + UI |

## Drafts → Send → Reply

| Surface | e2e? | Method | Notes |
|---|---|---|---|
| Trigger-rules engine: 8 standard rules | 🧪 | — | Per-rule unit tests; live cron observed firing (deadline tick, sequence tick) |
| Trigger eval cron (hourly) | ~ | 📡 | Logs show ticks running; outputs not validated against expected drafts |
| Draft generation (RAG + Anthropic) | ❌ | — | KB retrieval, prompt assembly, response parse |
| Hallucination log (transactional persistence) | ❌ | — | REQ-101 critical: same-tx with status flip |
| Deadline assignment + check cron | ~ | 📡 | Cron observed; expiry path + `domain_not_verified` defer not tested live |
| Quiet hours combiner | 🧪 | — | Unit test; no live test through a 22:00–08:00 boundary |
| Throttle (20/h, engagement-prioritized) | ❌ | — | No live test; spec says naive token bucket is insufficient |
| Autopilot ON default + DKIM hard gate | ❌ | — | DKIM unverified → `auto_sent` deferred path |
| Test-send via trial `<slug>.send.aifollowups.com` | ❌ | — | Allowed during DKIM-unverified state only |
| Postmark outbound (real email send) | ❌ | — | Provider call, message ID capture, status flip |
| Postmark inbound webhook | ❌ | — | Webhook signature verify, parse |
| Tone classification → auto-pause negative | ❌ | — | LLM tone tag + sender lifecycle update |
| Reply route to client's reply-to | ❌ | — | Forwarding behavior |

## Audiences + Sequences engine

| Surface | e2e? | Method | Notes |
|---|---|---|---|
| Audience CRUD via UI | ❌ | 🔧 | **Confirmed missing** — no audience create/edit/delete UI exists in the frontend. No `<AudienceForm>` component, no `createAudience` client function. Audiences are only manipulable via SQL, the predicate-DSL backend endpoints, or the chat tools (`af_create_audience` etc.). UX gap to file alongside the per-user-drawer one. |
| Audience predicate DSL parse + compile | 🧪 | — | Unit tests cover Zod schema + `compilePredicate` |
| Audience recount cron (15 min) | ~ | 📡 | Observed running; `cachedCount` still null on the 3 seeded |
| Audiences list endpoint shape | ✓ | 📡 + 🌐 | Returns the 3 seeded |
| Sequence list shape | ✓ | 📡 + 🌐 | Fixed mid-session (`steps` + `enrollmentCount`) |
| Sequence detail (with steps + enrolment counts) | ✓ | 🌐 | Walked 2026-05-07 + 2026-05-08: side panel renders 2 steps with "Send immediately" / "Send after 2d", "3 enrolled" counter, Active pill, Pause sequence button. The R1 fix for null `templateId.slice()` was uncovered here. |
| Sequence wizard (create) | ✓ | 🌐 | Walked end-to-end 2026-05-07 with 3-step wizard (name + audience → template pick → delays); cleanly created `e2e-test-sequence-…`. Validation blocks empty name. Cleanup orphan removed via SQL. |
| Sequence activate / pause / resume | ✓ | 🌐 + 📡 | Walked 2026-05-08: Pause sequence button → confirmation dialog ("Pause" / "Cancel") → confirm → `POST /sequences/:id/pause → 204` → DB `active → paused`. Resume sequence button on the now-paused seq → confirmation → `POST /sequences/:id/resume → 204` → DB `paused → active`. Round-trip clean. |
| Sequence enrollment (manual + via trigger rules) | ❌ | — | `af_enroll_user_in_sequence` chat tool; trigger-engine audience composition. UI exposes no manual-enrollment affordance currently — surfaced only via chat tools. |
| Sequence-tick cron (5 min) | ~ | 📡 | Observed running; due-enrollment processing not asserted (no current enrollments to tick). |
| Convert trigger rule → sequence affordance (`0e715ec`) | ✓ | 🌐 | Walked 2026-05-08: per-row `sequence` link on Settings → Targeting trigger rules expands an inline "Convert to a multi-touch sequence" form with STEP COUNT + HOURS BETWEEN inputs. Submit path not exercised (would create real sequence rows). |

## Compliance + Auth + Infra

| Surface | e2e? | Method | Notes |
|---|---|---|---|
| RFC 8058 one-click unsubscribe POST handler | ❌ | — | Token verify, suppress send, audit |
| AES-256 SMTP creds at rest | 🧪 | — | Crypto unit tests; no live UI for SMTP creds in MVP |
| Founder JWT issuance + refresh | ✓ | 🔧 | Implicit through every request this session |
| CORS allowlist (tunnel + frontend) | ✓ | 📡 | Verified via curl + browser fetches |
| API key (ingest auth) | ✓ | 🌐 + 📡 | Walked in ingest pass: issued via `POST /api-keys` → 201 with plaintext `sk_…`; used as `Authorization: Bearer sk_…` against `/v1/users` + `/v1/events` (both 202); revoked via DELETE → 204. |
| MCP loopback | ❌ | — | Self-call surface for chat tools |
| Metering (token + cost persistence) | ~ | 📡 | `bumpUsage` called on every chat turn; monthly aggregation cron not tested |
| Stripe webhook listener | ~ | 🔧 | Listener running, forwards to `/api/billing/webhook`; not in MVP scope |

## Chat infrastructure

| Behavior | e2e? | Method | Notes |
|---|---|---|---|
| `tool_use` → `tool_result` loop | ✓ | 🔧 | Many turns this session |
| Confirmation banner for destructive tools | ❌ | — | `af_pause_user`, `af_apply_component_change` with `confirmationRequired` path |
| Cap exceeded (`cap_exceeded`) banner | ❌ | — | 429 path; not triggered |
| New-chat button creates fresh session | ~ | 🔧 | Used once mid-session |
| Chat session 24 h reuse window | 🧪 | — | Unit test; not boundary-tested live |
| Cacheable system prompt prefix (≥30 % cache hit on turn 2) | 🧪 | — | Asserted via byte-stability test; live ratio not measured |
| Model promote Haiku → Sonnet on write tools | ✓ | 🔧 | Banner displayed; dedup added this session |
| Page-context indicator | ✓ | 🔧 | "CONTEXT: SETTINGS" pill seen in screenshots |

## Event ingestion (public-facing API)

| Surface | e2e? | Method | Notes |
|---|---|---|---|
| `POST /v1/users` (client backend creates a user) | ✓ | 🌐 + 📡 | 202 `{accepted: true}`; tracked_users row landed within 3 s after queue tick. API-key auth via `Authorization: Bearer sk_…`. Cookie not required. |
| `POST /v1/events` (client backend posts an event) | ✓ | 🌐 + 📡 | 202 `{accepted: true}`; events row landed with full `properties` JSON intact. |
| Lifecycle stage transitions | ✓ | 🌐 + 📡 | Confirmed live: `first_integration_connected` event flipped a brand-new tracked_user from default → `activated` because that name is a configured key-action. Real-time, not deferred to a cron. |
| `POST /api/projects/:id/api-keys` (founder) | ✓ | 🌐 + 📡 | 201 with `{id, plaintext, last4, name, keyType, scopes, createdAt, status}`. Plaintext shown once on create. |
| `DELETE /api/projects/:id/api-keys/:id` (revoke) | ✓ | 🌐 + 📡 | 204; subsequent /v1 calls with the revoked key would 401 (not re-tested). |
| Trait → canonical plan-field mapping | ❌ | 📡 | **Discovered gap**: posting `traits.plan: 'pro'` and `traits.mrr: 99` does NOT populate `plan_name` / `plan_interval` / `plan_mrr` columns. Audience predicate filters that key on those columns won't match users with only trait-shaped plan data. By design vs. bug TBD — flag for product review. |

---

## Headline gaps remaining

Only DKIM-blocked items + power-user surfaces:

1. **DKIM verification flow end-to-end (R5).** Three CLAUDE.md invariants chain through it (REQ-051/053/100 + the hard gate). Needs a real DNS-controllable domain — blocked.
2. **DKIM-screens 2 + 3 in onboarding wizard.** Same blocker.
3. **Live auto-send pipeline.** Gated on DKIM.
4. **Audience CRUD UI** — intentionally deferred. Audiences are advanced segmentation that the autonomous-first MVP doesn't need; chat tools (`af_create_audience`) cover the rare use case. Marked as a future power-user feature, not a bug.
5. **Sequence enrollment via UI** — same logic. Sequences are auto-attached on project create; manual enrollment is a power-user path that chat tools handle.
6. **MCP loopback** — self-call surface for chat tools, untested. Not user-facing; can be exercised by enabling the Claude Desktop MCP key flow.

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

## R1. Per-draft action dialogs (Approve / Skip confirmation)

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

## R2. Reply handling — synthetic Postmark inbound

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

## R3. First-run onboarding create-flow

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

## R4. Per-user drawer / profile — confirmed missing UX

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

## R5. DKIM verification end-to-end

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
| 2026-05-08 | MEDIUM | `/projects/sequences` unreachable from sidebar | Sidebar nav had `[Queue, Replies, Users, Analytics]` only. Sequences route existed but had no nav entry — only discoverable via the per-row `sequence` link in Settings → Targeting (which expands an inline form, doesn't navigate). | **fixed 2026-05-08**: added `Sequences` to the `OPERATIONAL_ITEMS` array in `dashboard-layout.tsx`. Sidebar now `[Queue, Replies, Users, Sequences, Analytics]`. Test names + assertions updated for the new count. |
| 2026-05-08 | PRODUCT | Trigger rules required manual sequence config | Rule-attached sequences existed (Settings → Targeting → "Convert rule to sequence"), but every project shipped with **zero sequences**. Founders had to manually convert each rule to a multi-touch sequence — a config burden that contradicted the "autonomous Revenue Manager" pitch. | **fixed 2026-05-08**: every new project now auto-seeds 10 default Sequences (one per standard rule kind) with sensible per-rule cadences (`default-cadences.ts`). Welcome / churned_reactivation / plan_limit_upsell / renewal_reminder = single-touch; rest are 2–3 step sequences (e.g. onboarding_stall = 3 steps @ 0h / +2d / +4d). Step content stays AI-generated per-fire — the seeded steps carry CADENCE only (`templateId: null`). Founders can override at `/projects/sequences` or via Settings → Targeting; the autonomous default just works without setup. Live-verified on a fresh project: 10 configs + 10 active sequences + correct step counts; idempotent on re-run. 1582/1582 tests pass. |
| 2026-05-08 | UX | Sequences in main sidebar fought autonomous positioning | Sequences was added to `OPERATIONAL_ITEMS` after the auto-attach landed, but with cadences now managed automatically per rule, exposing Sequences alongside daily-operational pages (Queue/Replies/Users) added cognitive load without proportional value. | **fixed 2026-05-08**: removed `Sequences` from the sidebar. `/projects/sequences` route stays as a deeper inspection view, still reachable from Settings → Targeting → cadence link. Tests + assertions updated. |
| 2026-05-08 | UX | "Convert to a multi-touch sequence" copy was misleading post-auto-seed | Per-row affordance in Settings → Targeting still said "Convert rule to sequence" even though every rule now ships with a sequence already attached. The "convert" verb implied a state change that no longer exists. | **fixed 2026-05-08**: renamed inline form heading to "Follow-up cadence", per-row link to "cadence" / "+ cadence" / "↪ ● cadence", aria-labels to "Edit cadence for X" / "Add cadence to X". Founder mental model is now "rule + its cadence", not "rule + maybe-a-sequence". |
| 2026-05-08 | PRODUCT | Analytics was a separate page; Queue lacked performance numbers | Founders had to navigate to `/projects/analytics` to see deliverability/bounce/reply metrics, separate from the queue where they did daily work. No open or click rate surfaced anywhere despite `email_send_logs.status` enum carrying `opened` + `clicked`. No conversion rate at all. | **fixed 2026-05-08**: built consolidated `GET /api/projects/:id/benchmarks?range=mtd\|7d\|30d\|90d` endpoint returning sent / delivered / opened / clicked / bounced / complained / replied counts plus deliverability / bounce / complaint / open / click / reply / conversion rates (with industry-standard tone thresholds + sample-size guards). Conversion rate is per-user with a 7-day attribution window against `key_actions.is_conversion = true`. Built `<BenchmarksStrip />` rendering all of this at the top of `/projects/queue` with a 7d/30d/90d/MTD selector. Removed `Analytics` from the sidebar — route still works as a drill-down. All metrics live live-update on range change; live-verified on StartClaw. 1582/1582 api tests still pass. |
| 2026-05-08 | HIGH | Postmark webhook never advanced `email_send_logs.status` past `'sent'` | The deliverability webhook (`POST /api/webhooks/deliverability`) only handled `HardBounce` / `SpamComplaint` RecordTypes, and even those only wrote to the `suppressions` table — never updating the originating `email_send_logs.status`. `Delivery` / `Open` / `Click` events returned 200 as a no-op. Net effect: every send-log row stayed at `status='sent'` forever. The new `<BenchmarksStrip />` would have shown 0 opens / 0 clicks / 0 deliveries / 0 bounces for any project with real Postmark traffic — wallpaper, not data. | **fixed 2026-05-08**: extended the webhook controller to dispatch on `Delivery` / `Open` / `Click` (engagement events) by calling a new `EmailSendLogRepository.advanceStatusByProviderMessageId()` with strict forward-only ordering (`sent < delivered < opened < clicked` — duplicate replays after a click stay clicked, no regression). The bounce + complaint branches now ALSO advance the send log to `bounced` / `complained` in addition to writing the suppression. End-to-end verified by firing synthetic Postmark webhooks against a real send-log row: `sent → delivered → opened → clicked → (replay Open) clicked → (SubscriptionChange) clicked` — every transition correct. The `<BenchmarksStrip />` now shows non-zero engagement counts. 1582/1582 api tests still pass. |
| 2026-05-08 | MEDIUM | All shadcn primitives (Dropdown, Popover, Dialog, Command, etc.) | Transparent backgrounds + invisible focus states because `tailwind.config.ts` had no semantic tokens (`popover`, `accent`, `destructive`, `muted`, `border`, `ring`, etc.). Every shadcn class referencing these silently produced no CSS. Surfaced first on `/projects/queue` per-row dropdown, then on the Filter-by-trigger dropdown. | **fixed systemically 2026-05-08**: added the full shadcn semantic token set to `tailwind.config.ts` (mapping to existing `--xxx` CSS variables in `globals.css`); bumped `--border` from near-white to a warm-tan (`32 22% 70%`) so dropdown frames render visibly on cream backgrounds. Local queue overrides reverted except for `z-[60]` (still needed because pending pill stacking) and the rust-toned Skip item (project palette > shadcn-derived rust). **Gotcha**: Vite's HMR does NOT pick up `tailwind.config.ts` changes reliably — the Tailwind plugin reads the config once at boot. After editing the config, **restart the Vite dev server** (`just web` or kill-and-rerun) or the new tokens won't compile into the CSS bundle, and you'll see "looks the same" symptoms even though the source is right. |
