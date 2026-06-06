# Mission Control (layout A) + Go-live activation — Design

- **Date:** 2026-06-06
- **Status:** Approved design (pre-implementation)
- **Scope:** Rebuild the post-auth landing (`/projects/dashboard`) into the unified "Mission Control" page (layout A): money line + Go-live activation + self-heal insights + pipeline + inline queue preview + activity. The full queue page (`/projects/queue`) stays untouched. The **wizard collapse** is a separate follow-up spec (out of scope here).
- **Branch note:** Implement on a fresh branch off `main`.

## Goal

Turn the current home — a weak duplicate of the queue with all-zero tiles and a "Voice me a campaign" hero — into a single command center that, every session, answers two questions: **"what has my AI done for my revenue?"** and **"what's the one thing I should do now?"** It must adapt to the new/stalled account (the VibeReception case: 0 sends, drafts stuck, rules matching nobody) by leading with activation + self-heal, never a dead empty state.

## Key decisions (from brainstorming)

1. **Route:** rebuild the composition at `/projects/dashboard`. `/projects/queue` stays as-is; the pipeline strip + "see all" link into it. **Queue preview inline** (top clusters), not a full inline merge.
2. **Money line uses real data only:** `sent` + `conversions` (+ `conversionRate`) from benchmarks. There is **no `$` revenue field** — do not fabricate one.
3. **Self-heal = the existing `insights` feed** — no new backend. Insights already return `{ kind, severity: urgent|recommendation|observation, title, message, action }` where `action` is `{kind:'route',label,route}` or `{kind:'chat',label,prompt}`.
4. **Activation = the existing `ConciergeBanner` milestone sources** (firstEventReceivedAt, domain.dkimVerified, any draft, any sent draft).
5. **Voice hero removed entirely** from the home — voice lives only via the app-wide chat dock.

## Current state (what we're changing)

`apps/web/src/routes/projects/dashboard.tsx` currently composes: `ConciergeBanner`, `FirstMomentBanner`, greeting, `SparklineStrip`, `QueueGlanceStrip`, `HeroVoiceCard`, `ActivityFeed`, `AnalyticsOverlay`. Data via `useDrafts`, `useReplies`, `useInsights`, `useAudiences`, `useEmailDomain`. The queue page (`queue.tsx`, ~1426 lines) owns the draft clustering (`groupByCohort`), `BenchmarksStrip`, status tabs, `DraftCard`/`ClusterCard`/`CohortCard` — **left untouched**; its card components are reused by the preview.

## Page sections (top → bottom)

1. **Greeting + Money line** (`MoneyLine`, new) — time-aware greeting + the impact line from `useBenchmarks(projectId, '7d')`:
   - Healthy: `"This week — {sent} sent · {conversions} conversions"` (+ `conversionRate` when ≥1 send).
   - Stalled/new (0 sent AND pending drafts > 0): `"{pendingCount} emails ready — approve to start sending."`
   - Brand-new (0 sent, 0 drafts): `"Your AI is set up. Connect your app to start sending."`
   *Replaces `SparklineStrip` on this page.*

2. **Go-live activation strip** (`GoLiveStrip`, new — evolves `ConciergeBanner`) — the single-next-action path over the four existing milestones (first event → domain verified → first draft → first send). Shows ✓ for done steps (collapsed), the **current** step expanded with its action + a **"Send me a sample"** fast-aha (calls the existing `POST …/onboarding/send-sample` via `useSendStarterSample`), and later steps greyed. When all four are done, renders a compact "live" confirmation instead. Dismiss state reuses the existing `arm.concierge.*` localStorage keys.

3. **Self-heal insights** (`InsightAlert`, new) — `useInsights(projectId)` filtered to `severity ∈ {urgent, recommendation}`, rendered as alert cards (urgent = rust accent, recommendation = mustard). Each renders its `action`: `route` → a `Link`; `chat` → a button that opens the chat dock pre-filled with `action.prompt` (use the existing chat-launcher). `observation`-level insights are NOT shown here (they fold into the activity feed, section 6).

4. **Pipeline strip** (`PipelineStrip`, new) — a horizontal funnel: Drafting · Needs review · Sending soon · Sent · Replies · Converted. Counts from `useDraftCounts(projectId)` (pending/needs-review/auto-sent/approved) + `useBenchmarks(7d)` (sent/replied/conversions). Each stage is a `Link` to `/projects/queue` with the matching tab/filter (or to Inbox for Replies). *Replaces `QueueGlanceStrip`.*

5. **Queue preview** (`QueuePreview`, new) — the top N (default 2–3) draft clusters via `useDrafts(projectId)` reusing the queue's `ClusterCard`/`CohortCard`/`DraftCard` grouping (import `groupByCohort` + the card components from the queue module; if they aren't exported, export them — a small, contained change). Header "Your queue" + "See all {total} drafts →" linking to `/projects/queue`. Empty state: "No drafts yet — they'll appear here as your AI writes them."

6. **Activity feed** (`ActivityFeed`, reused) — "What the AI is doing", with `observation`-level insights folded in (existing behavior).

7. **Benchmarks** — keep accessible as a collapsible "How your email is doing" (reuse `BenchmarksStrip`) or the existing `AnalyticsOverlay`, demoted below the fold. Not the hero.

**Removed from this page:** `SparklineStrip`, `QueueGlanceStrip`, `HeroVoiceCard` (voice hero — gone).

## Components & boundaries

- **New (one responsibility each):** `MoneyLine`, `GoLiveStrip`, `InsightAlert`, `PipelineStrip`, `QueuePreview`, and the rebuilt `dashboard.tsx` composition that arranges them.
- **Reused:** `ActivityFeed`, `BenchmarksStrip`/`AnalyticsOverlay`, `FirstMomentBanner`, queue card components + `groupByCohort`, chat-launcher, all hooks (`useDrafts`, `useDraftCounts`, `useReplies`, `useInsights`, `useBenchmarks`, `useEmailDomain`, `useSettings`, `useSendStarterSample`).
- **Removed:** `SparklineStrip`, `QueueGlanceStrip`, `HeroVoiceCard` imports/usages on the dashboard (the component files may remain in the repo if referenced elsewhere — verify and only delete if unused).

## Data flow

All existing TanStack Query hooks; no new endpoints. Money line ← `useBenchmarks('7d')` + `useDraftCounts` (pending). Activation ← the milestone sources `ConciergeBanner` already reads (`Project.firstEventReceivedAt` via `/auth/me` concierge state, `useEmailDomain().dkimVerified`, draft existence, sent existence). Self-heal ← `useInsights`. Pipeline ← `useDraftCounts` + `useBenchmarks`. Queue preview ← `useDrafts`.

## Adaptive / empty / error states

- **New account (0 of everything):** Money line = "Connect your app…"; activation strip front-and-center on step 1 (connect); pipeline all-zero but labelled; queue preview empty-state copy; no insights. Never blank.
- **Stalled (drafts pending, 0 sends — VibeReception):** Money line = "N emails ready — approve to start"; insights surface the stall (`rules_no_matches` / `dkim_blocking`) with their actions; activation shows the blocking step.
- **Healthy:** Money line shows real sends/conversions; activation collapses to "live"; insights minimal.
- **Loading:** each section renders a skeleton; the page never shows a blank region (mirror the reveal's skeleton approach).
- **Hook error:** a section that errors shows a small inline "couldn't load" with retry; it must not crash the whole page.

## Testing (Vitest + Testing Library)

- `MoneyLine`: the three adaptive states (healthy / stalled-with-pending / brand-new) from mocked benchmark+counts.
- `GoLiveStrip`: single-next-action selection across milestone combinations; "Send me a sample" wired to the mutation; "all done" → live state.
- `InsightAlert`: renders title/message; `route` action → link with correct href; `chat` action → opens chat with the prompt; `observation` excluded by the parent filter.
- `PipelineStrip`: stage counts from mocked hooks; each stage links to the right queue filter.
- `QueuePreview`: renders top-N clusters from mocked drafts; "see all" link; empty state.
- Composition: dashboard renders the sections in order, voice hero absent, with all hooks mocked.

## Out of scope (later specs)

- Wizard collapse (URL → reveal → Mission Control, deferring domain/SDK/import here).
- Net-new self-heal one-click backend actions beyond what insights already provide.
- Retiring / merging the full `/projects/queue` page.
- Real `$` revenue attribution (no data source yet).
