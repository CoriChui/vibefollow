# Chat-first onboarding & voice-driven campaigns — design spec

**Date:** 2026-05-21
**Author:** brainstormed with the AI assistant
**Status:** approved design — next step is an implementation plan
**Related:** `docs/feedback-2026-05-20.md` (item 10 background — Sardor voice transcript), `services/api/src/modules/chat/` (existing chat module), `apps/web/src/components/chat/ChatSlideOver.tsx` (existing chat surface)

---

## 1. Overview & goals

We are reshaping the post-onboarding experience so the AI assistant is the centerpiece of the product, not a corner widget. Two specific founder asks from Sardor's 2026-05-20 transcript shape this work:

1. *"I want users to know what to do next — send events, verify they arrived."*
2. *"Let me create a custom campaign by speaking it."*

The work has three parts that ship together:

- **Chat-first layout.** Replace the sidebar+tabs project dashboard with a chat-first surface for founders with `chatFirstUiMode = true`. The chat takes the primary canvas; pages remain reachable via a thin icon rail. A togglable "comfort mode" reverts to today's labeled sidebar layout.
- **Concierge layer.** A state-machine that wraps the chat with first-time UX — a dismissible banner, an injected concierge greeting in the chat itself, a 7-day first-event celebration. Guides founders through wiring their first event without leaving the chat surface.
- **Voice-driven campaigns.** A 6-stage pipeline (capture → transcribe → parse → confirm → fire → success) that turns a 60-second voice prompt into a real `Sequence` row with a new `one_shot` flag. Reuses the existing audiences + sequences + draft engine; bypasses the hourly cron for immediate evaluation.

The implementation plan (next step after this spec) should decompose into three milestones, sequenced so each is shippable in isolation behind the `chatFirstUiMode` flag:

- **M1 — Chat-first layout + togglable sidebar.** Schema (`User.chatFirstUiMode`), icon rail, hero card shell, inline chat surface, pinned cards column, `Cmd+K` palette, mobile breakpoint. No concierge, no voice yet — but founders with the flag on already see the new layout.
- **M2 — Concierge state machine + 3 new tools + 5 rich cards.** Schema (`Project.firstEventReceivedAt`), ingestion hook, banner, greeting, celebration, `af_recent_events` / `af_generate_event_curl`, rich card renderers for 5 existing tools.
- **M3 — Voice pipeline + rollout.** Schema (`Sequence.one_shot`), `/voice/transcribe`, `VoiceCampaignParserService`, `VoiceCampaignEvaluator` processor, `af_create_voice_campaign`, inline confirmation card, 4-week rollout cadence.

### Why now

- The AI is the differentiator. A sidebar+tabs layout makes Vibefollow indistinguishable from Klaviyo + AI bolt-on.
- The chat module is already mature: 15+ tools, SSE streaming, session persistence, summarizer, mobile dock, confirmation banners. This is re-skinning + targeted additions, not a rewrite.
- Voice closes the loop on the autopilot promise. If we tell founders "set it and forget it," forcing them to click five tabs every visit contradicts the pitch.

### Success criteria (measured 4 weeks post-launch)

- **TTFE** (time-to-first-event from founder's backend) drops by ≥30% vs the previous cohort.
- ≥40% of founders create a voice campaign in their first post-onboarding session.
- Sidebar-mode founders see ≥95% feature parity (no chat-only paths).
- ≥30% of returning founders discover and use `Cmd+K` within 2 weeks.
- No regression in autopilot reliability — every voice-created sequence respects throttle, quiet hours, deadline, hallucination log.

### Non-goals (out of scope this round)

- TTS / assistant speaking back. Voice is input-only.
- Native mobile app voice — browser only.
- Multi-language voice (English-only at launch; instrumented for cohort failure rates).
- Chat-native treatment of full pages (Users / Replies / Drafts pages stay reachable via the icon rail with their current layouts — deferred to a later stage).

---

## 2. Surfaces & layout

### Desktop default — chat-first mode

```
┌────┬───────────────────────────────────────┬─────────────┐
│ ⊟  │                                       │             │
│ 📥 │  Hero card on top                     │  Pinned     │
│ ⚡ │  ┌─────────────────────────────────┐  │  cards      │
│ 👥 │  │  ▸ TRY IT LIVE                  │  │             │
│ 💬 │  │  Voice me a campaign            │  │  ┌────────┐ │
│ 📚 │  │      [🎙 animated mic, big]     │  │  │ 3      │ │
│ ⚙️ │  │  "Send a re-engagement to..."   │  │  │ Pending│ │
│ 💳 │  └─────────────────────────────────┘  │  │ drafts │ │
│    │                                       │  └────────┘ │
│ ←  │  Chat surface below                   │             │
│    │  ┌─────────────────────────────────┐  │  ┌────────┐ │
│    │  │ Messages…                       │  │  │ Last 3 │ │
│    │  │                                 │  │  │ replies│ │
│    │  │ ┌─────────────────────────────┐ │  │  └────────┘ │
│    │  │ │ Ask anything…       [🎙]    │ │  │             │
│    │  │ └─────────────────────────────┘ │  │  ┌────────┐ │
│    │  └─────────────────────────────────┘  │  │ Today's│ │
│    │                                       │  │ sends  │ │
│    │                                       │  └────────┘ │
└────┴───────────────────────────────────────┴─────────────┘
 48px    primary chat surface (~70%)         ~280px column
```

### Five surface elements

1. **Thin icon rail (48 px)** on the left edge. Drafts, Sequences, Audiences, Users, Replies, Knowledge, Settings, Billing, plus a project switcher pinned at the bottom. Tooltips on hover. A `←` toggle at the bottom expands the rail into the labeled sidebar (comfort mode); state persists per founder in `localStorage` under `arm.ui.sidebar` (`'icons' | 'labeled'`, default `'icons'`) and is also written to the `User.chatFirstUiMode` column via a debounced API call.

2. **Hero "Voice a campaign" card** at the top of the main column on the project root route (`/projects/:id`). Disappears once the chat has any message history; cycles back in on the next session with new suggested prompts. Eyebrow `▸ TRY IT LIVE`, serif headline *Voice me a campaign*, big animated mic (~80 px). Suggested prompts rotate every 6 s.

3. **Chat surface** fills the rest of the main column. Same `ChatSlideOver` component, rendered inline (not as a slide-over) in chat-first mode. Empty state shows a big mic above a normal text input; populated state collapses to the standard chat layout with a smaller mic icon in the input bar.

4. **Pinned cards column (~280 px)** on the right. Three slots by default: pending drafts count, last 3 replies (with tone badges), today's auto-sends. Cards are clickable and deep-link to the respective full page. Hidden below 1024 px viewport.

5. **Cmd+K palette** — global keyboard shortcut. Fuzzy search across pages, users, drafts, sequences. Also accepts natural-language commands ("send a test email to konstantin") which fall through to the chat orchestrator with a confirmation banner.

### Sidebar mode (comfort mode)

The icon rail expands to a 220 px labeled sidebar identical to today's layout. The hero card and pinned-cards column also disappear — sidebar mode keeps the existing project page layout untouched. The chat slide-over returns as the only chat surface. Founders can A/B themselves between modes via the rail toggle.

### Mobile (<768 px)

Icon rail collapses into a top-left menu button. No pinned cards column. Hero card remains on the dashboard but the chat opens in the existing mobile slide-over dock (full-height sheet). `Cmd+K` is replaced by a search icon in the top bar.

### Contextual breadcrumb above chat input

A thin pill — *"Project: Alpha · Talking about: Konstantin Tsoy"* — visible only when the conversation has resolved to a specific user/draft/sequence. Each segment is clickable.

---

## 3. Concierge behavior

The concierge wraps the chat with first-time UX. It is stateful per project and fades into the background once the founder is active.

### State machine

| State | Condition | Banner | Concierge greeting in chat | Hero prompts |
|-------|-----------|--------|-----------------------------|--------------|
| `pre_event` | `first_event_received_at IS NULL` AND banner not dismissed | "Get your first event in" — 4-step inline checklist + "Open assistant" CTA | "Welcome, Konstantin. Let's wire your first event." + 3 quick actions | event-wiring |
| `first_event_seen` | `first_event_received_at` within last 7 days AND celebration not dismissed AND voice CTA not yet clicked | "✓ First event received from `<event_type>`. You're live." + "Voice your first campaign →" CTA | "Events are flowing — [N] in the last hour. Want to draft your first campaign?" | campaign-creation |
| `active` | all other cases | hidden | blank empty state | campaign + insight |

Banner dismissal is per-founder, stored in `localStorage` under `arm.concierge.banner.dismissed.{projectId}`. No schema change for dismissal state. The `pre_event` state has no project-age cap — slow-starting founders return to the same help they had on day one. The `first_event_seen` celebration lingers 7 days so off-hours first-event ingestion is not missed.

### Concierge greeting mechanics

The greeting is a system-injected React component rendered above the chat history when conditions match. It is NOT counted as a chat turn (no LLM context cost). The founder responds by clicking a quick action or typing in the input.

Three quick actions per state:

- `pre_event`: *"Show me an event curl"* / *"Open setup docs ↗"* / *"Verify my events are arriving"*
- `first_event_seen`: *"Voice a campaign"* / *"Show me my users"* / *"Draft to dormant trial users"*
- `active`: no greeting renders

Each quick action either pre-fills the input + auto-submits, or invokes an external link.

### Suggested prompt rotation on the hero card

Four prompts per state, cycling every 6 seconds with a subtle fade. Chosen from a static list per state — no LLM call to generate them (too slow, too unpredictable for marketing-facing copy). Rotates between sessions so returning founders see new prompts on each visit; the card cycles back in with fresh suggestions rather than disappearing permanently after the first interaction.

---

## 4. Voice pipeline

Six stages, each with a clear contract so failures are isolated and recoverable.

### Stage 1 — Capture (browser)

`MediaRecorder` API records to `audio/webm; codecs=opus`. Max duration **60 seconds** — auto-stops at the cap. The ceiling keeps cost predictable, parsing tractable, and forces the founder to be concise. First-time use triggers `getUserMedia` permission prompt; denial falls back to a "type your campaign instead" text field with no nag-loop.

### Stage 2 — Transcription (server-side)

Audio uploads to `POST /api/projects/:id/voice/transcribe` (multipart, 5 MB max). Backend forwards to **OpenAI Whisper API**:

- Already have `OPENAI_API_KEY` configured (used for embeddings) — no new vendor.
- $0.006/min — at 1000 founders × 5 voice campaigns/month × 20 s avg = ~$10/month total.
- Materially better than browser `SpeechRecognition` on accented English; the expected founder personas are non-native English speakers building global SaaS.

Returns `{ transcript: string, durationMs: number }`. Whisper invocation uses the existing retry/timeout pattern from the embedding service — 2 retries with exponential backoff, 30 s hard timeout.

### Stage 3 — Parse (Claude with tool-use)

Transcript routes to a new `VoiceCampaignParserService` that calls Claude with a single tool. Input schema:

```ts
{
  audience: {
    matchExisting?: { audienceId: string; name: string };
    newCriteria?: { name: string; filterExpression: string };
    estimatedSize: number;
  };
  sequence: {
    name: string;
    steps: Array<{ stepNumber: number; delayHours: number; subject: string; body: string }>;
  };
  oneShotInferred: boolean;       // founder's intent: ad-hoc vs recurring
  confidence: number;              // 0-1
  reasoning: string;               // surfaced in confirmation card "Why?" + hallucination log
}
```

The system prompt includes:
- The project's existing audiences and their filter expressions — biases the parser toward `matchExisting`.
- The brand profile + voice fine-tune content — keeps tonal alignment.
- A rubric distinguishing one-shot ("send", "blast", "one-time") from recurring ("set up", "auto-send to all future").

Confidence below `0.4` short-circuits to a "show transcript + ask founder to type" fallback.

### Stage 4 — Confirmation card (inline in chat)

Renders as the AI's response to the voice message:

- **Transcript at top** with a "✎ edit & retry" link that re-opens the parse step with corrected text.
- **Audience block** — either *"Will use existing audience: **Dormant Trial Users** (47 members)"* with a dropdown to switch, OR *"Will create new audience: **`event:trial_signup AND last_active < -14d`** (47 members)"* with the filter shown editable.
- **Sequence block** — collapsed step previews; click each to expand the editable subject + body.
- **Toggle** — *"☐ Save as recurring sequence (defaults to one-time send)"*, pre-checked per `oneShotInferred`.
- **"Why?" expandable** — collapsed by default. When opened, shows the parser's `reasoning` string verbatim: *"Parsed your phrase 'dormant trial users' to the existing audience because it has a name match and the filter expression aligns with your description."* Lets curious founders verify the AI's logic without cluttering the card.
- **Primary CTA** — *"Confirm & queue drafts"* (large, mid-century styled, rust-accent).
- **Secondary** — "Cancel" / "Edit transcript".

A 0-member audience warning blocks the primary CTA: *"This audience matches 0 users — nothing will send. Edit the criteria or pick a different audience."*

### Stage 5 — Fire

On confirm, `POST /api/projects/:id/voice-campaigns` with the edited payload. Backend wraps in a single transaction:

1. Resolve or create the `Audience` row (idempotent on `name` per project).
2. Create the `Sequence` row with `one_shot` per founder's toggle.
3. Create `SequenceSteps` rows.
4. Persist the full transcript + parse + reasoning to the **hallucination log** (REQ-101) — same row as the sequence creation, same transaction, never split.
5. Enqueue an immediate evaluation job: `VoiceCampaignEvaluator.enqueue({ sequenceId })`. The processor evaluates the audience and queues drafts via the existing draft engine within seconds — respecting throttle (20/hr), quiet hours, and the project's draft deadline (3 h default).
6. Return `{ sequenceId, audienceId, draftCount, firstSendEarliest }`.

### Stage 6 — Success

Confirmation card transitions to: *"✓ Sequence created. 47 drafts queued. First send at 5:23 PM (3h review window) — or approve all now to skip the wait."* with deep links to the Drafts page (filtered to this sequence) and the new Sequence row.

### Failure recovery / persistence

- Transcript persisted to `localStorage` under `arm.voice.draft.{projectId}` from Stage 3 onward — survives page reload until founder confirms or explicitly cancels.
- Parse failures keep the transcript visible with retry / type-instead options — never lose the founder's words.
- Postmark/eval failure on Stage 5 → sequence row stays in `created` status (not `fired`) with a banner on the Sequences page: *"This sequence didn't fire. Retry?"*

---

## 5. Tool extensions & rich card embeds

### Three new tools

| Tool | Purpose | Input | Output |
|------|---------|-------|--------|
| `af_recent_events` | Concierge "are events arriving" check | `{ projectId, limit? }` | `{ events: Array<{type, createdAt, userEmail}> }` |
| `af_generate_event_curl` | Concierge event-wiring snippet | `{ projectId, eventType? }` | `{ curl, dashboardUrl }` — falls back to `'user_signup'` when type omitted |
| `af_create_voice_campaign` | Voice-driven sequence creation | parsed structure from Stage 3 (edited by founder) | `{ sequenceId, audienceId, draftCount, firstSendEarliest }` |

`af_recent_events` and `af_generate_event_curl` are read-only — safe to invoke without confirmation. `af_create_voice_campaign` is destructive and uses the **inline confirmation card from Section 4**, not the existing `ConfirmationBanner`. The banner is "yes/no — adequate for `af_send_test_email`"; voice campaigns require review + edit before commit. Other destructive tools continue using `ConfirmationBanner`.

### Five existing tools graduate to rich cards

| Tool | Today | Rich card |
|------|-------|-----------|
| `af_list_users` | numbered list of emails | Sortable table with engagement score column, "Open in Users →" deep link, multi-select with bulk-tag |
| `af_list_drafts` | titles + status | Draft-stack — each as a mini card with eyebrow `PENDING`/`AUTO_SENT`/`SENT`, subject, recipient, deadline countdown, hover-expand preview |
| `af_list_replies` | sender + first line | Thread strip — sender avatar, tone badge, preview, "Open thread" link |
| `af_summarize_replies` | bullet list | Summary card with sentiment distribution bar + top 3 themes as eyebrow rows |
| `af_list_sequences` | name + status | Sequence cards — name, audience size, step count, last-fired timestamp, paused/active badge |

Each rich card has a consistent footer: `[ Open in <Page> → ]` deep link that pre-applies the chat's filter on the destination page.

### Rendering mechanism

`ToolCallCard.tsx` is extended with a renderer registry. Tools with a registered rich renderer get their dedicated component; everything else falls back to the existing collapsible default. Future tools default to safe text + graduate to rich cards incrementally.

```ts
// apps/web/src/components/chat/tool-renderers/registry.ts
const RENDERERS: Record<string, ComponentType<{ result: unknown }>> = {
  af_list_users: UsersResultCard,
  af_list_drafts: DraftsResultCard,
  af_list_replies: RepliesResultCard,
  af_summarize_replies: ReplySummaryCard,
  af_list_sequences: SequencesResultCard,
  af_create_voice_campaign: VoiceCampaignConfirmationCard,
};
```

### Out of scope this round

Other existing tools (`af_list_audiences`, `af_list_trigger_rules`, `af_list_templates`, `af_list_projects`, `af_send_test_email`, `af_skip_draft`, `af_pause_sequence`, `af_toggle_trigger_rule`, `af_preview_*`) keep their current renderers. Adding 5 rich cards validates the pattern; the rest graduate in the next batch once real usage data is in.

---

## 6. Schema changes & migrations

Two new columns. One new index (partial). One backfill.

### Prisma

```prisma
model Project {
  // ... existing fields
  firstEventReceivedAt DateTime? @map("first_event_received_at")
}

model Sequence {
  // ... existing fields
  oneShot Boolean @default(false) @map("one_shot")
}

model User {
  // ... existing fields
  chatFirstUiMode Boolean @default(true) @map("chat_first_ui_mode")
}
```

### Migration SQL (`prisma/migrations/<timestamp>_chat_first_onboarding/migration.sql`)

```sql
ALTER TABLE projects ADD COLUMN first_event_received_at TIMESTAMPTZ NULL;
CREATE INDEX projects_first_event_idx ON projects(first_event_received_at);

ALTER TABLE sequences ADD COLUMN one_shot BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX sequences_active_one_shot_idx
  ON sequences(project_id, status)
  WHERE one_shot = false;

ALTER TABLE users ADD COLUMN chat_first_ui_mode BOOLEAN NOT NULL DEFAULT true;

-- Backfill first_event_received_at for existing projects
UPDATE projects p
SET first_event_received_at = sub.min_created
FROM (
  SELECT project_id, MIN(created_at) AS min_created
  FROM events
  GROUP BY project_id
) sub
WHERE p.id = sub.project_id;
```

### Ingestion hook

`EventsService.recordEvent` adds an idempotent first-event guard:

```ts
await this.prisma.project.update({
  where: { id: projectId, firstEventReceivedAt: null },
  data: { firstEventReceivedAt: new Date() },
});
// Row not updated when firstEventReceivedAt is already set; no error, no overhead.
```

The `WHERE first_event_received_at IS NULL` clause makes the call truly idempotent — concurrent writes from a burst of events for a virgin project all attempt the update, exactly one succeeds, the rest are silent no-ops. No locking needed.

### Audiences / audience_members

No changes. Voice campaigns reuse the existing audience schema. The parser produces a `filterExpression` matching the existing audience grammar (defined in `services/api/src/modules/audiences/` — same grammar used by trigger rules and manually-authored audiences). Byte-match on an existing audience's expression → reuse that row; no match → create via the standard `AudienceService.create` path. No special "voice-audience" flag — voice-created audiences are indistinguishable from manually-created ones after creation.

### Hallucination log

Already exists per REQ-101. Voice campaign creation transaction writes one row with `prompt = full voice transcript`, `retrievals = brand profile + existing audiences + voice fine-tune content`, `reasoning = parser's reasoning string`, `confidence = parser's confidence float`. No schema change.

---

## 7. Feature flag & rollout

**Flag:** `User.chatFirstUiMode` (schema above). Drives chat-first vs sidebar-first layout. Toggleable from the icon rail and from Settings → Preferences.

**Rollout — 4 weeks:**

| Week | Action |
|------|--------|
| 1 | Schema + backend tools shipped behind flag. Flag defaults to `false` for existing founders, `true` for new sign-ups. Existing founders see no change. |
| 2 | Concierge + voice pipeline complete; flag stays gated. Internal QA: konstantin@crm.deal flips to `true` on dev/staging and exercises the surface for a week. Full e2e battery + manual exploratory testing. |
| 3 | Flip `true` for the next 5 founders manually (cohort A). Compare TTFE, first-campaign-shipped, drop-off vs the previous-week sidebar cohort (B). Single in-app survey question after first session. |
| 4 | If cohort A metrics ≥ B, default `true` for all new sign-ups. Existing founders migrated cohort-by-cohort over the following month, with an email announcing the change + a "revert to classic" link. |

**No version-pinning of the API.** Frontend reads `chatFirstUiMode` from `/api/auth/me` (one new boolean alongside `plan`, `isAdmin`, `planAnniversary`). Rendering branches on the value. The backend doesn't care which mode the founder is in — all existing endpoints work for both surfaces.

---

## 8. Testing strategy

### Backend (Jest, ~30 new tests)

| Subject | Tests |
|---------|-------|
| `VoiceCampaignParserService` | mock Claude; happy path (existing audience match), happy path (new audience creation), low-confidence fallback, malformed tool output, brand-profile injection, voice fine-tune injection |
| `VoiceCampaignEvaluator` processor | enqueues drafts via existing draft engine, respects throttle, marks sequence `fired` on success, leaves `created` on failure with retry record |
| `af_recent_events` / `af_generate_event_curl` / `af_create_voice_campaign` | each gets a unit spec + at least one e2e spec routing through the chat orchestrator |
| `EventsService.recordEvent` first-event hook | fires once per project, idempotent under concurrent writes (5 simultaneous calls), no-op for projects already set |
| Migration backfill | seed pre-migration state, run migration, assert correct `first_event_received_at` on all projects |
| `ConciergeStateHelper` (`services/api/src/modules/chat/concierge-state.helper.ts`, new file — computes the state from `Project.firstEventReceivedAt` + the founder's `localStorage`-mirrored dismissal flags posted to `/api/concierge/dismiss`, exposed via `/api/auth/me`) | each transition path, banner-dismissed handling, edge cases at the 7-day boundary |

### Frontend (Vitest + Testing Library, ~25 new tests)

| Subject | Tests |
|---------|-------|
| `VoiceCapture` | idle → recording → transcribing → confirmation transitions, 60 s auto-stop, permission denied → text fallback, animation classNames per state |
| `VoiceCampaignConfirmationCard` | renders all parsed sections, edit transcript opens retry, 0-member blocks CTA, toggle inverts `one_shot`, fire calls `/voice-campaigns` |
| `ConciergeBanner` | copy per state, dismiss writes localStorage, CTA links, hides at 7-day boundary |
| `HeroVoiceCard` | prompts rotate at 6 s, mic state animations, cycling pauses on hover |
| `IconRail` / sidebar toggle | `←` flips to labeled, persists to localStorage + writes `chatFirstUiMode` to API, mobile breakpoint |
| Rich card renderers | each of the 5 graduated tools, deep-link footers, JSON → component contract |
| `CommandPalette` | `Cmd+K` opens, fuzzy search across stub data, NL command forwards to chat with confirmation, Esc closes |

### E2E (Postgres + Redis + mocked Whisper + mocked Claude, ~5 specs)

- Voice campaign happy path — `/voice/transcribe` returns canned transcript → `/voice-campaigns` with parsed structure → assert `Sequence(one_shot=true)` + `Audience` + drafts queued + hallucination log row, all in one transaction.
- Voice campaign with existing audience match — parser returns `matchExisting`; assert no new audience row.
- First-event ingestion hook — POST event to virgin project → assert `firstEventReceivedAt` set → POST another event → assert column unchanged.
- Concierge state-machine via `/auth/me` — verify founder's concierge state cycles as events arrive and banner is dismissed.
- Rollout flag — founder with `chatFirstUiMode=true` gets chat-first surface; `false` gets sidebar-first; mid-session flip works without re-login.

### Browser walks (delegated to the `browser` agent)

- Chat-first landing renders, hero card animates, mic responds to click.
- Sidebar toggle flips between icon rail and labeled sidebar; state persists across reloads.
- Concierge banner appears for `pre_event`, dismisses to localStorage, replaced by celebration on first event.
- Voice campaign happy path — click hero mic → record (mock audio) → confirmation card with parsed data → edit subject line → confirm → success card → click "view drafts" → land on filtered Drafts page.
- `Cmd+K` palette opens, "drafts" routes to Drafts page, "send test to konstantin" forwards to chat.
- Mobile breakpoint — hero stacks above chat, icon rail collapses to menu button.

---

## 9. Risks & open questions

### Top risks (ranked by likelihood × severity)

1. **Whisper accuracy on heavy accents may misparse into the wrong audience criteria.** Mitigation: confidence threshold (`<0.4` blocks confirmation card and shows transcript-with-fallback). Confirmation card always shows raw transcript next to parsed structure so founder can verify before committing. Escalation: switch to Deepgram with language-detect if field reports come in.
2. **Audience filter-expression drift across voice campaigns** — parser produces slightly different expressions for semantically identical prompts ("dormant trial users" vs "trial users who haven't done anything in 2 weeks"). Mitigation: include existing audiences in parser's system prompt — strongly bias toward `matchExisting`. A weekly audience-dedup sweep that proposes merges is deferred to a follow-up iteration.
3. **Voice latency feels slow.** Worst case: 60 s clip → upload (1–2 s) → Whisper (1–3 s) → Claude parse (2–4 s) = 4–9 s total. Mitigation: shimmer animation per stage with stage-specific labels. Optimistically render transcript as soon as Stage 2 returns so founder reads while Stage 3 runs. Escalation: Deepgram streaming if real founder feedback shows intolerance.
4. **`Cmd+K` palette discoverability** — power-user feature; may stay at 10–15% adoption despite the 30% target. Mitigation: "⌘K to search" hint in icon rail tooltip + first-hover onboarding tooltip on the search icon.
5. **Existing founders flipping to chat-first hate it** — abandon the product instead of toggling back. Mitigation: opt-in for existing founders (not opt-out), email announcement with one-click "stay on classic" link, A/B metrics gate the default flip in Week 4.
6. **Cost.** Whisper ($0.006/min) + Claude parse (~$0.01/campaign) + existing draft generation. Worst case ~$0.02 per voice campaign at 1000 founders × 5/month = $100/month. Trivial relative to existing draft generation cost.

### Open questions (revisit post-launch)

- Multi-language voice — explicitly out of scope for v1. Instrumented: track low-confidence rate per week; if >15% in any 7-day window, prioritize language detection in the next iteration.
- TTS (assistant speaking back) — out of scope for v1. Revisit only if voice-input metrics are strong.

---

## Locked decisions

| Topic | Decision |
|-------|----------|
| Scope | Unified concierge (chat extension + voice campaigns, both ship together) |
| Trigger | Hybrid — banner + concierge greeting on chat open + first-event celebration |
| Layout | Chat-first with rich card embeds; pages preserved |
| Sidebar | Togglable comfort mode — chat-first default, founders can flip back to labeled sidebar |
| Voice placement | Hero "Voice a campaign" card on dashboard + big mic in empty chat states |
| Voice campaign output | Always persisted `Sequence` with `one_shot` flag |
| Concierge `pre_event` rule | No project-age cap |
| Concierge celebration window | 7 days, dismissible at any point |
| Transcription | OpenAI Whisper API |
| Voice max duration | 60 seconds |
| Confirmation card | Inline in chat (not modal); replaces `ConfirmationBanner` for `af_create_voice_campaign` only |
| Rich card initial batch | 5 tools (users, drafts, replies, summarize_replies, sequences) |
| Hero card lifecycle | Cycles back periodically with new prompts; does not permanently disappear |
| AI reasoning surfacing | Collapsed "Why?" expandable on the confirmation card + hallucination log (no separate page) |
| Rollout | 4 weeks; cohort A in week 3, default flip in week 4 |
