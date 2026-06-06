# Sell-first onboarding + streamed starter emails — Design

- **Date:** 2026-06-06
- **Status:** Approved design (pre-implementation)
- **Scope:** New-user onboarding flow + 2–3 auto-generated, progressively-streamed "starter emails". The unified **Mission Control** landing page (layout A) is a **separate, follow-up spec** — out of scope here.
- **Branch note:** Implementation must run on its own branch off `main` (NOT the in-flight `feat/welcome-suppressed-on-import` branch).

## Goal

Maximize trial→paid conversion by making the new user reach a "wow" in under a minute and a first real send shortly after. Show value *before* asking for work. The product already does the hard part automatically (reads the site, learns the voice, writes emails, seeds 10 lifecycle triggers); today that value is hidden behind a 6-step setup wizard and a silently-generated template the founder never sees. We surface it.

## Locked decisions (from brainstorming)

1. **Full collapse** of the wizard: `URL → reveal → app`. Domain / SDK / key-actions / CSV-import become optional in-app "turn it on" surfaces, never blocking.
2. **Progressive stream** generation: kick off on URL submit; reveal each email the moment it's ready.
3. **Three moments:** Welcome (acquisition) · Onboarding-nudge / `onboarding_stall` (activation) · Trial-expiring / `trial_expiring` (conversion).
4. **Sequence:** build this (onboarding + starter emails) first; Mission Control next.
5. **#1 fast-aha:** "Send yourself the Welcome email" via the trial-subdomain test-send path.
6. **Preview honesty:** previews use the *real* default-template styling + *real* brand voice/product facts; per-recipient copy is still generated fresh at send time. Framed as "an email your AI would write" — representative, not byte-identical.

## Current state (what we're changing)

- **Wizard:** `apps/web/src/routes/onboarding/` — 6 steps: `step-1-project` (URL/name/TZ → triggers crawl), `step-2-kb` (product facts), `step-3-email-domain` (DNS), `step-4-connect` (API key + event verify), `step-5-review` (key actions/cadence), `step-6-import` (CSV). Value lands only after all of it.
- **Generation chain (background, silent):** `step-1` → `POST onboarding/auto-import` → `OnboardingImportService.autoImport` (crawl + product facts) → `BrandProfileService.enqueueCaptureIfNeeded` → `BrandCaptureProcessor` (Haiku DOM/vision/voice, ~$0.02) → on `capturedVersion === 1`, enqueues **`template-pregenerate`** which generates **exactly 1** default-styling Template via `ComponentDataGenerator.generate()`. The founder never sees it.
- **Activation tracking:** `ConciergeBanner` (`apps/web/src/components/dashboard/concierge-banner.tsx`) shows 4 milestones (first event / domain verified / first draft / first send) from `Project.firstEventReceivedAt`, `Domain.dkimVerified`, draft/sent rows. `FirstMomentBanner` celebrates milestones.

## Target flow

```
Signup → /onboarding (one input: product URL) → /onboarding/reveal (stream 3 emails) → "Go live" → dashboard (guided activation)
```

The crawl + brand capture + 3-email generation kick off on URL submit; the reveal screen streams results in.

## Backend design

### Starter-email generation (new)
- **Entity:** `OnboardingStarterEmail` table — `(id, projectId, moment, status, subjectSamples jsonb, html text, text text, isFallback bool, createdAt, updatedAt)`, unique `(projectId, moment)`. `moment ∈ {welcome, onboarding_stall, trial_expiring}`. `status ∈ {pending, ready, failed}`.
- **Orchestration:** extend the post-brand-capture chain. After the default-styling Template exists (existing `template-pregenerate`), enqueue generation of the 3 starter emails **in parallel** (one job per moment, or one job fanning out). Each writes its own row → `ready`.
- **Generator:** extend `ComponentDataGenerator.generate()` with a `moment` parameter so the Haiku prompt produces moment-appropriate copy (welcome vs. stalled-onboarding nudge vs. trial-ending urgency). Render through the default template's composition (`mjml-composer`) using the real brand tokens → compiled `html` + `text` + 3 `subjectSamples`. Reuse `resolveCtaUrl` so no preview ships a dead/`#` link.
- **Cost cap:** 3 Haiku calls under the existing ~$0.10 per-project template budget (`CostTracker` / `TemplateBudgetExceeded`). Idempotent: re-run returns existing rows.
- **Fallback (mandatory — the reveal must never break):** if a moment's generation fails or exceeds a timeout (~30s), write the row as `ready` with `isFallback = true` and solid brand-agnostic default copy for that moment. The frontend contract stays simple: all three rows resolve to `ready`.

### Endpoint
- `GET /projects/:id/onboarding/starter-emails` → `{ items: [{ moment, status, subjectSamples, html, text, isFallback }] }` (always 3 entries; `pending` until each resolves). Frontend polls (~2s) for the progressive reveal.

### Send-a-sample (fast-aha)
- `POST /projects/:id/onboarding/send-sample` `{ moment }` → renders the starter email and sends it to the founder's account email via the existing **`TestEmailService`** (trial subdomain, bare `hello@<trial-parent>` From — the path fixed in `feat/draft-orchestrator-preflight-dedup`). Returns `{ ok, messageId }`. No DKIM/domain required.

## Frontend design

### Routes
- `/onboarding` — single screen: "What do you sell?" → product URL (name optional; timezone auto). Submit = create project + trigger auto-import (reuse `step-1` logic, stripped to URL). 
- `/onboarding/reveal` — polls `starter-emails`; renders 3 cards.
  - Each card: moment label ("When someone signs up →"), branded email preview (compiled `html` in a sandboxed iframe), subject-variant chips, a live "writing… ✓" narrative. Welcome lands first.
  - States per card: `pending` → skeleton + narrative; `ready` → email; `ready & isFallback` → email (no error shown).
  - Primary CTA **"Go live"** → dashboard. Secondary "tweak vibe" → re-render styling with another vibe. Inline "Send me the Welcome" → send-sample.
- Old wizard step routes (`kb`, `email-domain`, `connect`, `review`, `import`) are removed from the linear flow; redirect to the dashboard (their functionality moves to in-app cards — see below).

### Dashboard first-run guidance (evolve `ConciergeBanner`)
Implements the six recommendations:
1. **Fast-aha card** — "See it work now → Send yourself the Welcome email" (trial-subdomain send). Top of the dashboard for un-activated projects.
2. **Single-next-action "path to live"** — only the current step is expanded; auto-done steps collapsed (✓ "We read your site, wrote your emails, set up 10 triggers"); later steps greyed. Advances on milestone change. Steps: ① Connect app (API-key snippet + "waiting for first event…", reuse `step-4`), ② Verify domain (pre-filled, auto-poll, reuse `step-3`). Each has a **"do it for me" / no-code** escape ("Import a CSV instead").
3. **AI-does-setup** — KB facts auto-saved from crawl (editable in Settings), key actions auto-suggested+applied silently, domain pre-filled.
4. **Self-heal alerts** — detect stalls and offer one-click plain-language fixes. First case: imported users `welcome_suppressed` → "Enable lifecycle emails?" (depends on the `feat/welcome-suppressed-on-import` work). Others: "rules matching nobody", "domain unverified", "drafts failing".
5. **Proactive Reese** — chat greets and leads ("Send a sample, connect your app, or email your users now?"); every empty state has one CTA + one revenue reason.
6. **Money + milestones** — each step states what it unlocks; first event / first send / first conversion fire `FirstMomentBanner` celebrations that nudge the next step; the empty "money line" becomes the live revenue line on connect.

## Deferred activation — where the old steps go

| Old wizard step | New home |
|---|---|
| KB / product facts | Auto-saved from crawl; edit in Settings → Knowledge |
| Key actions / cadence | Auto-suggested + applied; edit in Settings |
| Email domain (DNS) | Dashboard "Verify domain" card (reuse `step-3` screens as a panel) |
| Connect / API key | Dashboard "Connect app" card (reuse `step-4`) |
| CSV import | Dashboard "Import users" card / no-code path (reuse `step-6`) |

## Data & state

- **Onboarding completion redefined:** "done" = URL submitted + reveal viewed (persist via `Project.onboardingCompletedStep` or equivalent). The remaining journey is activation, tracked by the existing `ConciergeBanner` milestones — not wizard steps.
- Starter emails persisted so refresh / returning users see resolved state.

## Error handling & edge cases

- **Bad/unreachable URL:** brand capture fails → all three starter emails use `isFallback` copy; reveal still shows 3 emails + a gentle "we couldn't fully read your site — refine later." Never dead-ends.
- **Slow generation:** skeleton + narrative; timeout → fallback row.
- **Refresh mid-reveal / returning user:** reveal reads persisted rows; already-onboarded users skip onboarding → dashboard.
- **Multiple projects:** everything keyed by `projectId`.

## Testing (TDD)

- **Backend (unit, mock Anthropic):** generator produces moment-appropriate copy for each of the 3 moments; fallback row written on generation failure/timeout; idempotency; cost-cap enforcement; `resolveCtaUrl` applied (no `#`/dead links).
- **Backend (int, real DB):** generation persists 3 rows; endpoint returns correct streaming statuses; send-sample posts via `TestEmailService` with bare-localpart From.
- **Frontend (component):** reveal card states (pending → ready → fallback) and polling; "Go live" navigation; send-sample action; activation strip single-next-action advancement logic.

## Risks & open questions

- **Latency:** brand capture + 3 Haiku calls ≈ 20–40s. Mitigated by progressive reveal + fast first card + fallback. Acceptable.
- **Full-collapse risk:** removing the guided wizard means users must complete domain/SDK from the dashboard. The self-heal + single-next-action design is what keeps completion high — it must be strong, not a passive checklist.
- **Existing users mid-wizard:** redirect stale wizard deep-links to the dashboard; no users should be stranded.
- **Preview honesty:** representative-but-real framing agreed (decision 6).

## Out of scope (future specs)

- Mission Control unified page (layout A).
- No-code event integrations (Segment/Zapier) beyond CSV.
- Multi-vibe template gallery / full template editor.
