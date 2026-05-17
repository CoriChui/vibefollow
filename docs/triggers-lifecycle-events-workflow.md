# Triggers, lifecycle, and events — the engagement workflow

A single document that explains how AI Revenue Manager turns user activity into follow-up emails. Written for product / engineering review; assumes no prior context on the codebase.

---

## Implementation status (2026-05-17)

Verification of plan claims against shipped code (`services/api/src/modules/ai-engine/trigger-engine/**`, `services/api/src/modules/lifecycle/**`, `services/api/src/modules/trigger-rules/**`, `services/api/prisma/schema.prisma`).

**Bucket counts:** Shipped 24 · Shipped with delta 2 · Not shipped 0 · Superseded 0.

**8-rule match status (REQ-040 baseline retention axis — all shipped):**

| Rule (plan §3.1) | Code location | Status |
|---|---|---|
| `welcome` | `services/api/src/modules/ai-engine/trigger-engine/rules/welcome.rule.ts` | ✓ shipped |
| `onboarding_stall` | `services/api/src/modules/ai-engine/trigger-engine/rules/stuck-onboarding.rule.ts` | ✓ shipped |
| `activation_nudge` | `services/api/src/modules/ai-engine/trigger-engine/rules/activation-nudge.rule.ts` | ✓ shipped |
| `conversion_push` | `services/api/src/modules/ai-engine/trigger-engine/rules/conversion-push.rule.ts` | ✓ shipped |
| `trial_expiring` | `services/api/src/modules/ai-engine/trigger-engine/rules/trial-urgency.rule.ts` | ✓ shipped |
| `at_risk_winback` | `services/api/src/modules/ai-engine/trigger-engine/rules/re-engagement.rule.ts` | ✓ shipped |
| `payment_failed` | `services/api/src/modules/ai-engine/trigger-engine/rules/payment-failed.rule.ts` | ✓ shipped |
| `churned_reactivation` | `services/api/src/modules/ai-engine/trigger-engine/rules/win-back.rule.ts` | ✓ shipped |

Plus two expansion-axis rules (`plan_limit_upsell`, `renewal_reminder`) at `rules/plan-limit-upsell.rule.ts` and `rules/renewal-reminder.rule.ts`, registered in `STANDARD_RULE_MATCHERS` (`rules/index.ts`). The `custom_segment` matcher is wired (`rules/custom-segment.rule.ts`) — Stage B is no longer pending.

**Deltas worth flagging:**

- §3.1 says "The schema reserves a 9th kind, `custom_segment`, for founder-authored predicates (Stage B; expected to ship next)." Actual: the enum has 11 values (10 standard + `custom_segment`), and `custom_segment` plus its DSL compiler (`services/api/src/modules/trigger-rules/dsl/compile-predicate.ts`) and the four chat tools (`af-compose-trigger-rule`, `af-toggle-trigger-rule`, `af-delete-trigger-rule`, `af-clone-trigger-rule`) have all shipped. §7's "Stage B for `custom_segment`" paragraph is stale on the same axis.
- The hourly cron is implemented as a BullMQ repeatable job (`TRIGGER_RULES_JOB_NAME = 'trigger-rules-hourly'`, schedule from `AI_ENGINE_HOURLY_CRON`) — not `@Cron` decorators. Plan wording ("hourly cron") is correct in spirit; the implementation detail is BullMQ.

---

## TL;DR

The platform is built on three primitives that compose into one autonomous workflow:

| Primitive | What it is | Where it lives |
|---|---|---|
| **Events** | Atomic facts the client's backend reports — "user X did Y at time Z" | `events` table; ingested via `POST /v1/events` |
| **Lifecycle stage** | A computed enum that summarises where each user is in the funnel | `tracked_users.lifecycle_stage` column; recomputed on every event |
| **Trigger rules** | Per-project predicates that decide *when* a follow-up email should be generated for a given user | `trigger_rule_configs` table; one row per (project, kind) |

The workflow runs in two loops:

1. **Per-event** (real-time): every `POST /v1/events` updates the user's lifecycle stage and engagement score.
2. **Hourly cron**: walks every project's enabled trigger rules, picks matching users, and asks Claude to draft a personalised email. Drafts auto-send at their deadline (default 3 hours later) unless the founder approves / edits / postpones / skips first.

There is no manual approval queue. Autopilot is **on by default** — the product is a Revenue Manager, not an inbox.

---

## 1. Events: the input layer (✓ shipped)

### 1.1 The contract

Clients report user activity by POSTing to a public REST endpoint:

```http
POST /api/v1/events
Authorization: Bearer sk_<project-api-key>
Content-Type: application/json

{
  "external_user_id": "user_123",
  "name": "trial_started",
  "timestamp": "2026-05-05T12:34:56Z",
  "properties": { "plan": "pro" }
}
```

`POST /api/v1/events/batch` accepts up to 100 at a time.

### 1.2 What's enforced

- **Authentication**: bearer key scoped to one project. Issued + revocable from the dashboard's *Settings → Ingest API keys* section.
- **Schema validation**: Zod-validated. `external_user_id` and `name` required; `timestamp` defaults to ingest time.
- **Event-name format**: lowercase snake_case, 2-80 chars, must start with a letter.
- **Idempotency**: events are deduped by SHA hash of `(external_user_id, name, timestamp)` for a 5-minute window. Client retries within that window are safe; longer-window retries can produce duplicates (this is on the production-blocker list).
- **Rate limit**: per-project, applied at the controller layer.
- **Auto-create**: an event for an unknown `external_user_id` creates a `tracked_users` row at `lifecycle_stage='signed_up'` automatically.

### 1.3 Recognised event names that drive lifecycle

The state machine reads four event names directly:

- `trial_started` — promotes to `trial`
- `subscription_changed` — promotes to `activated` (post-trial) or `converted` (when paired with a conversion-flagged KeyAction)
- `subscription_cancelled` — promotes to `cancelled`
- `payment_failed` — promotes to `past_due`

Plus `signup` — used by the Welcome and Stuck-Onboarding rules as the canonical "real-world signup time" anchor.

All other event names are opaque to the state machine but feed the engagement score and the founder-defined KeyActions (see §3.4).

> **Integrator gotcha:** `subscription_created` is **not** a recognised name. Clients emitting only `subscription_created` will see their users stuck at `onboarding` forever. The contract is `subscription_changed`, payload-as-snapshot, à la Stripe webhook.

---

## 2. Lifecycle stages: the running state (✓ shipped)

### 2.1 The stages

```
signed_up → onboarding → trial → activated → converted → past_due
                    ↓                          ↓               ↓
                                          at_risk         cancelled → churned
                                                         ↓
                                                    unsubscribed
```

10 stages total: `signed_up`, `onboarding`, `trial`, `activated`, `converted`, `past_due`, `at_risk`, `cancelled`, `churned`, `unsubscribed`.

### 2.2 How transitions fire

The `LifecycleService.recomputeForUser` method runs **inside the same database transaction as every event ingest**. It re-reads all of the user's events, recomputes the engagement score, and applies the state machine. Side effects:

- Stage is monotonic forward, with one reverse edge: `at_risk → activated` (so a re-engaged user can be brought back into the active fold without manual intervention).
- The recompute is bounded by an advisory lock per user, so concurrent ingests for the same user can't race.
- A separate hourly sweeper (`LifecycleSweeperProcessor`) walks active users and downgrades to `at_risk` after 3 days of inactivity — the only stage transition driven by a clock rather than an event.

### 2.3 The promotion DAG

```mermaid
flowchart LR
    SU[signed_up] -->|first event| ON[onboarding]
    ON -->|trial_started| TR[trial]
    ON -->|key actions ≥ threshold| AC[activated]
    TR -->|subscription_changed > trial_started| AC
    AC -->|isConversion KeyAction satisfied| CN[converted]
    AC -->|3 days inactive sweeper| AR[at_risk]
    AR -->|key actions ≥ threshold| AC
    CN -->|payment_failed > subscription_changed| PD[past_due]
    PD -->|subscription_changed > payment_failed| CN
    AC -->|subscription_cancelled| CL[cancelled]
    CN -->|subscription_cancelled| CL
    CL -->|sweeper, 30d after subscription_cancelled| CH[churned]
    AC -->|suppression: unsubscribe / complaint| US[unsubscribed]
    CN -->|suppression: unsubscribe / complaint| US
```

All transitions on the diagram now have writers:

- `cancelled → churned` is driven by the lifecycle sweeper (cron `0 3 * * *`) — a user at `cancelled` is promoted to `churned` once their most recent `subscription_cancelled` event is older than `CHURN_AFTER_CANCEL_DAYS` (default 30). This is what makes the `churned_reactivation` trigger rule reachable.
- `* → unsubscribed` is driven by `SuppressionService.suppress` — when a Suppression is created with status `unsubscribe` (RFC 8058 one-click) or `complaint` (Postmark spam-complaint webhook), the matching TrackedUser's `lifecycle_stage` is flipped to `unsubscribed`. Hard bounces deliberately don't promote (an unreachable mailbox is not an opt-out).

### 2.4 KeyActions: the activation contract

Each project defines its own KeyActions — the events that count as "the user did something meaningful." A KeyAction maps one event name to a weight and a "is conversion?" flag.

- `keyActionsDone.length >= LIFECYCLE_ACTIVATION_THRESHOLD` (default 1) promotes `onboarding → activated`.
- An `isConversion=true` KeyAction satisfied promotes `activated → converted`.
- If a project hasn't defined any KeyActions yet, a fallback heuristic kicks in: count distinct non-`signup` event names. Once any KeyAction exists, the founder's definition takes precedence.

This is what lets the same code run for a CRM (where "first deal created" is activation) and a developer tool (where "first build run" is activation) without per-project code branches.

---

## 3. Trigger rules: the decision layer (✓ shipped)

### 3.1 The 10 standard rule kinds (✓ shipped; all 11 enum values incl. `custom_segment` are live — see status section)

| Kind | Fires when... | Stage filter |
|---|---|---|
| `welcome` | Signed up within the last 24 h | signed_up / onboarding / trial / activated |
| `onboarding_stall` | Signed up ≥ 48 h ago and ≤ 2 KeyActions done | onboarding |
| `activation_nudge` | Inactive ≥ 3 days, ≤ 2 KeyActions done | onboarding / activated |
| `conversion_push` | Mid-trial, days 5-10 | trial |
| `trial_expiring` | Trial ends within 48 h | trial / activated |
| `at_risk_winback` | Engaged user silent ≥ 3 days | at_risk |
| `payment_failed` | Payment failed (dunning) | past_due |
| `churned_reactivation` | Cancelled ≥ 7 days ago | churned |
| `plan_limit_upsell` | Most recent `usage_warning` event has `usagePercent ≥ 80` (configurable) within last 7 days, and no upsell draft sent in 30 days | activated / converted |
| `renewal_reminder` | Latest `subscription_changed` event's `renewal_at` is within 7 days from now (configurable), no reminder sent in 30 days | activated / converted |

The schema reserves a 9th kind, `custom_segment`, for founder-authored predicates (Stage B; expected to ship next).

> **Historical note:** the `payment_failed` and `conversion_push` slots used to be named `upsell_ready` and `feature_highlight`, after the rules originally planned for those slots. The rename migration (`20260505100000_rename_misnamed_trigger_rule_values`) brought the schema in line with what the matchers actually do. Two genuine rules — true upsell and feature announcement — remain on the next-sprint backlog and will get their own kinds when added.

### 3.2 The evaluator pipeline

```mermaid
flowchart TB
    Cron[Hourly cron tick] --> LP[For each active project]
    LP --> CFG[Load enabled rule configs by priority]
    CFG --> RM[For each rule kind]
    RM --> M{Run matcher Prisma query}
    M -->|Candidates| G1{do-not-send gate}
    G1 -->|fail| LOG1[log + skip]
    G1 -->|pass| G2{frequency-preset gate}
    G2 -->|fail| LOG2[log + skip]
    G2 -->|pass| ORC[DraftOrchestrator]
    ORC --> KB[RAG: top-K KB chunks]
    KB --> LLM[Claude generation]
    LLM --> VAL{Content validator}
    VAL -->|violation| REJ[reject + log]
    VAL -->|ok| ESC{Auto-escalate?}
    ESC -->|yes| DPE[persist as escalated]
    ESC -->|no| DP[persist as pending + start deadline]
    DP --> SCH[lifecycle sweeper waits for deadline]
    SCH --> SEND[email-sending: Postmark API]
    SEND --> AUDIT[Hallucination log row in same DB tx]
```

### 3.3 The gates (in order of application)

1. **Project status filter** — the evaluator only loads projects with `status='active'`; `paused_manual / paused_bounce / paused_spam` are skipped entirely.
2. **Rule-specific predicate** — each matcher's Prisma query (signup window, lifecycle stage, KeyAction counts, etc.).
3. **Do-not-send gate** — 5 universal conditions, all must pass:
   - Lifecycle stage ≠ `unsubscribed` (terminal — never engage again)
   - User has no recent negative reply (sentiment-classified by ToneAnalyser)
   - User's `lastEventAt` ≥ `MIN_RECENT_INACTIVE_HOURS` ago (default 4 h) — prevents spamming someone mid-session
   - User not manually disabled
   - Email not on the project's suppression list (status: unsubscribed / bounced / spam)
   - **Note:** the gate no longer blocks `lifecycleStage === 'converted'`. Whether each rule should engage paying customers is a per-rule decision, expressed in the matcher's stage filter. Without this, expansion-axis rules (`plan_limit_upsell`, `renewal_reminder`) couldn't function.
4. **Frequency-preset gate** — `conservative / balanced / aggressive` caps how often any one user can receive a draft.
5. **Throttle** — max 20 drafts/hour/project, prioritised by engagement score (top-N pick, not token bucket).
6. **Quiet hours** — 22:00-08:00 in client timezone; deadlines that fall inside the window are pushed forward.
7. **DKIM verification** — drafts can be created but won't auto-send until the project's domain has `dkimVerified=true`. Unverified-domain drafts defer (`deadline_at += 1 h`) instead of sending through a transient subdomain.

### 3.4 Why programmatic, not LLM-judged

The decision *whether* to send is rule-based. The decision *what to write* is AI. Reasons:

- **Auditability** — every send persists prompt + retrievals + reasoning + confidence in the same DB transaction as the status flip (REQ-101). The firing decision is reproducible from the predicate JSON alone.
- **Throttling guarantees** — a programmatic gate can hard-cap "≤20/hour/project". An LLM-judged gate can't.
- **Cost** — no Claude call per user per rule per hour. Only when something actually fires.

---

## 4. End-to-end workflow (✓ shipped)

```mermaid
sequenceDiagram
    autonumber
    participant Client as Client backend
    participant API as Ingest API
    participant DB as Postgres
    participant Cron as Hourly cron
    participant Eval as Trigger evaluator
    participant Orc as Draft orchestrator
    participant Claude as Anthropic API
    participant Mail as Postmark

    Client->>API: POST /v1/events {trial_started}
    API->>DB: INSERT event + recompute lifecycle (same tx)
    Note over DB: user → trial<br/>engagement score updated
    API-->>Client: 202 Accepted

    Note over Cron: 1 hour later
    Cron->>Eval: trigger-rules-hourly job
    Eval->>DB: load enabled rule configs
    Eval->>DB: match users for trial_expiring
    Eval->>Eval: do-not-send + frequency gates
    Eval->>Orc: survivors[]

    Orc->>DB: load user, project, KB embeddings
    Orc->>Claude: generate draft (cached prefix + dynamic suffix)
    Claude-->>Orc: subject + body_html + body_text + reasoning
    Orc->>Orc: content validator (CTAs, urgency, AI self-id)
    Orc->>DB: INSERT draft (pending) + audit row (same tx)
    Note over DB: deadline_at = now + 3h

    Note over DB: 3 hours later
    DB->>Mail: lifecycle sweeper sends approved drafts
    Mail-->>DB: message-id + sent_at
    DB->>DB: status: pending → auto_sent (same tx as audit update)
```

### 4.1 The autopilot rule

Drafts auto-send at their deadline **unless** the founder takes action first:
- **Approve** → sends immediately
- **Edit** → sends edited version at deadline
- **Postpone** → push deadline back
- **Skip** → discard the draft

If autopilot is off and the deadline passes, the draft is **discarded**, not held. The product never accumulates a backlog of unread approval requests — that would defeat the "Revenue Manager" framing.

### 4.2 Compliance baseline (REQ-061, REQ-062, REQ-100, REQ-101)

Non-negotiable on every send:
- **RFC 8058 one-click unsubscribe** — POST endpoint, not GET redirect.
- **AES-256 at rest** for SMTP / API credentials, masked in UI, never logged.
- **Hallucination log is mandatory and transactional** — `prompt + retrievals + reasoning + confidence` persisted in the same DB transaction as the `pending → sent` status flip. Splitting them across two transactions would create a sent email with no audit row on a crash.

---

## 5. Configuration surface (✓ shipped)

What the founder can adjust from the dashboard:

| Surface | Lives in | Used by |
|---|---|---|
| Sending domain + DKIM/DMARC | `email_domains` | Auto-send gate |
| Email frequency preset | `settings.frequency_preset` | Frequency-preset gate |
| Deadline hours (default 3, range {1,2,3,4,8,24}) | `settings.deadline_hours` | Lifecycle sweeper |
| Quiet hours (default 22-08, client TZ) | `settings.quiet_hours_start/end` | Quiet-hours math |
| Reply-to address | `settings.reply_to` | Email-sending |
| KeyActions (event-name → weight, is_conversion) | `key_actions` | Lifecycle promotion + engagement score |
| Trigger rules (toggle, reorder, edit predicate JSON, attach template) | `trigger_rule_configs` | Trigger evaluator |
| Templates (MJML skeletons + brand profile slots) | `templates` | Email rendering |
| Knowledge base (uploaded docs, scraped landing pages) | `knowledge_chunks` (pgvector) | RAG retrieval for the LLM prompt |
| Audiences (DSL-compiled saved segments) | `audiences` | `custom_segment` rules + sequences |
| Sequences (multi-touch chains over a base trigger) | `sequences` | Sequence-tick scheduler |
| Pause / resume project | `projects.status` | All schedulers |

---

## 6. Coverage gaps and roadmap

What this design covers well today vs what's not yet there. Honest assessment for the PM.

### 6.1 What's at production parity with industry baselines

The 8 standard rules cover the **trial / retention** axis at parity with Customer.io, Userlist, Encharge, Loops, Vero, Drip:
- New-user welcome
- Stuck-onboarding nudge
- Activation nudge
- Mid-trial conversion push
- Trial-ending urgency
- Re-engagement
- Failed-payment dunning
- Churned win-back

Compliance + autonomous-mode safety (REQ-101 transactional audit, RFC 8058 unsubscribe, DKIM gating, throttle, quiet hours, suppression) all pass production-readiness review.

### 6.2 What's thin vs the "Revenue Manager" positioning

The product name promises *expansion*, not just retention. The expansion-axis gaps are still being closed:

| Gap | Industry baseline | Status |
|---|---|---|
| Plan-limit / usage-cap upsell (>80% quota) | Encharge, MadKudu, Pocus, Inflection | **Shipped** — `plan_limit_upsell` rule + post-conversion gate redesign |
| Renewal reminder (30/7/1 day cadence) | Encharge ships 14 templates; quasi-mandatory under FTC + California auto-renewal laws | **Shipped (single window)** — `renewal_reminder` rule with configurable `daysBefore`; multi-window cadence (30 d / 7 d / 1 d as separate triggers) is a future cloning exercise |
| Seat-invite / team-expansion | Pocus playbook category; drives 25-40% of ARR for per-seat SaaS | P2 |
| New-feature announcement | Encharge ships 13 templates; founder expectation | P2 |
| Multi-touch sequences as a rule-level default | Industry: trial sequences add 20-30% conversion | **Shipped end-to-end.** Runtime: `TriggerRuleConfig.triggerRuleConfigId` on a `Sequence` enrols survivors instead of single-shot draft generation; idempotent on the one-active-per-user constraint. Authoring: Settings → Targeting now has a per-rule "+ sequence" / "↪ sequence" affordance that creates or removes the attachment, plus pause/resume + per-step enrolment counts. Prompt: every step receives `## Sequence position` (step N of M, previous subject, hours-since) so consecutive emails differ in opener / framing / CTA. Manual e2e verified Step 1 vs Step 2 subjects vary genuinely (e.g. "How's your first week going, Yui?" → "Quick question about your workspace"). |
| Weekly / monthly value digest | Userlist: "single most underrated retention email" | P3 |
| NPS / CSAT trigger with detractor routing | Gainsight: 1 h follow-up recovers 58% of detractors vs 14% at 48 h | P3 |

### 6.3 Known structural issues

The synthesis from earlier in this branch identified seven structural issues. All seven are now resolved (kept here for the audit trail):

- ~~**`do-not-send` gate blocks all `converted` users from every rule.**~~ Resolved: global converted-block removed; per-rule stage filters now decide who qualifies. The two new expansion rules explicitly include `activated ∪ converted`.
- ~~**`cancelled → churned` transition has no writer.**~~ Resolved: lifecycle sweeper now also promotes `cancelled` users to `churned` after `CHURN_AFTER_CANCEL_DAYS` (default 30) past their last `subscription_cancelled` event. The `churned_reactivation` rule is reachable.
- ~~**`* → unsubscribed` transition has no writer.**~~ Resolved: `SuppressionService.suppress` now flips `lifecycle_stage` to `unsubscribed` for `unsubscribe`/`complaint` sources. Hard bounces deliberately don't (unreachable ≠ opt-out).
- ~~**Bounce / spam doesn't auto-pause a project.**~~ Resolved: `DeliverabilityThresholdService` runs after every Postmark webhook and flips `project.status` to `paused_bounce`/`paused_spam` past the configured rolling-24h threshold + min-volume floor.
- ~~**No idempotency key on Postmark sends.**~~ Resolved: every rendered message carries `metadata.idempotencyKey = draft-${id}`; the send-orchestrator now distinguishes definite-reject errors (compensate) from ambiguous failures (keep the EmailSendLog so the deadline scheduler does not retry-and-duplicate).
- ~~**Event ingest dedupe is 5-minute Redis TTL only.**~~ Resolved: Postgres unique index `events_dedupe_unique` on `(project_id, tracked_user_id, name, occurred_at)` is now the dedupe authority; Redis stays as the fast pre-filter. Ingest processor catches Prisma P2002 and skips downstream side effects.
- ~~**No REST kill switch on `projects`.**~~ Resolved: `PATCH /api/projects/:id` accepts `{status: 'active' | 'paused_manual'}` (other statuses reserved for webhook handlers).

One latent bug uncovered during manual e2e testing of the rule-attached sequences flow:

- ~~**`SequenceTickProcessor` was silently using `NoOpDraftOrchestrator`.**~~ Resolved (commit `4cc9b34`): `AI_ENGINE_DRAFT_ORCHESTRATOR` injection token wasn't exported from `AiEngineModule`, so the optional inject in the sequence-tick processor resolved to `undefined` and fell back to the no-op default — silently. Bug had been latent since sequences first shipped because nobody had attached one to an active rule end-to-end before. Fix: add the token to the module's `exports`.

### 6.4 Recently shipped

Most recent:
- **Manual end-to-end verification of the rule-attached sequence path.** 3 enrolments → 3 step-1 drafts (with `sequence_step_id` populated) → backdated `next_send_at` → 3 step-2 drafts. Step 1 vs step 2 subjects + bodies are genuinely varied — Claude obeys the "do NOT repeat the previous opener / framing / CTA" instruction. Surfaced and fixed one latent DI bug in the process (`SequenceTickProcessor` falling back to `NoOpDraftOrchestrator` because the token wasn't exported from `AiEngineModule`).
- **Founder-facing convert-rule-to-sequence panel.** Settings → Targeting now has a per-rule "+ sequence" / "↪ sequence" affordance. Clicking expands a panel with a step-count + delay-between-steps form (no sequence) or a status pill + step list + Pause/Resume + Revert + per-step enrolment counts (sequence attached). Previously only reachable via the REST API.
- **Tabbed Settings page.** Four tabs along the natural axes — Sending / Targeting / Content / Integrations — replace the single 13-section scroll. Tab state syncs to `window.location.hash`; legacy in-app deep links (e.g. `#trigger-rules`, `#mcp-keys`) still resolve to the right tab.
- Multi-touch sequences are now the rule-level path: any `TriggerRuleConfig` with an attached `Sequence` enrols survivors instead of firing a single draft. Rules without a sequence keep the original single-shot behaviour. The trigger-rules tick log now reports `sequenceEnrolments` alongside `draftsEmitted/Skipped/Rejected`.
- Postmark sends now distinguish definite rejection (4xx, auth, inactive recipient) from ambiguous failure (5xx, network timeout). Definite rejections compensate; ambiguous failures keep the EmailSendLog in place so the deadline scheduler does not re-send and risk a duplicate. Each rendered message carries a stable `metadata.idempotencyKey = draft-${id}` for future Postmark-side reconciliation.
- `cancelled → churned` and `* → unsubscribed` lifecycle promotions now have writers (sweeper + suppression service respectively).
- Bounce / spam auto-pause: per-project rolling-24h rate check after every Postmark webhook flips `project.status` to `paused_bounce`/`paused_spam` past threshold.
- Event dedupe is now backed by a Postgres unique index on `(project_id, tracked_user_id, name, occurred_at)` — Redis TTL stays as the fast pre-filter.
- Two new expansion-axis rules — `plan_limit_upsell` (default: fires at 80% of plan cap, configurable event name + threshold + cooldown) and `renewal_reminder` (default: 7 days before `renewal_at`, 30-day cooldown). Both target `activated ∪ converted`.
- Removed the do-not-send gate's global block on `lifecycleStage === 'converted'`. Engagement with paying customers is now a per-rule decision via the rule's `lifecycleStage` filter.

Previously:
- Promoted gate-decision logging from `debug` to `info` so refusals are visible at the default log level.
- Fixed the stuck-onboarding matcher to filter on the historical signup event's `occurredAt` instead of `TrackedUser.createdAt` (backfilled / migrated users now match).
- Wired the Welcome rule's `withinHours` predicate (was declared in the schema but never read).
- Added a fallback activation heuristic for projects without configured KeyActions.
- Added `PATCH /api/projects/:id` REST kill switch.
- Dropped a row-insert-time bound from `LifecycleService.recomputeForUser` so backfilled events no longer disappear from the all-time count.
- Expanded Welcome's lifecycle filter so it can catch users at `onboarding` (the lifecycle service flips `signed_up → onboarding` on first event, which had been stranding Welcome to a microsecond window).
- Cast `project_id = $1::uuid` in the RAG raw query (was failing every draft once it reached the orchestrator).
- Added `stripJsonFence` helper for Claude responses wrapped in ```` ```json ```` fences.
- Fixed the `multiple_ctas` validator that was double-counting a single button.

End-state of the verification run after these fixes: **21 candidates → 21 drafts persisted** (previously 0).

---

## 7. What's next (△ delta — `custom_segment` + chat tools have shipped since this was written; see status section)

The original three sprint thrusts (expansion axis · operational lockdown · multi-touch) all landed during this branch — see §6.3 for the resolved-issues audit and §6.4 for the shipped-feature trail. What remains is more product-shaped than infra-shaped:

**Founder authoring depth (deliberately deferred).** Per-step template picker, custom delay per step, drag-to-reorder, A/B variants. The autopilot framing makes these hard to add without drift toward Customer.io-style author-everything ergonomics. The right time to add any of them is when a real founder asks; until then, the sequence editor stays minimal (step count + interval + pause/resume/revert) and Claude does the per-step content variation via the prompt block.

**Remaining industry-baseline rules** (P2 / P3 from §6.2):
- Seat-invite / team-expansion (per-seat SaaS expansion play; needs an event signal from clients that seats are being added).
- New-feature announcement (broadcast-style, not predicate-based; would slot in as a custom_segment + sequence pair once Stage B custom_segment authoring ships).
- Weekly / monthly value digest (retention-anchor email; needs a digest-content service to summarise the user's last N events).
- NPS / CSAT trigger with detractor routing (depends on an inbound NPS signal — out of scope until a survey integration lands).

**Stage B for `custom_segment`** — the schema reserves it but the DSL compiler + chat tools (`af_compose_trigger_rule`, `af_toggle_trigger_rule`, `af_delete_trigger_rule`, `af_clone_trigger_rule`) are still pending. Once they ship, founders can author bespoke predicates without touching code, which unlocks the four rules above as authoring exercises rather than engineering work.

**Reconciliation worker for ambiguous Postmark sends.** The send-orchestrator now keeps the `EmailSendLog` in place on a network-timeout / 5xx instead of compensating, so the deadline scheduler doesn't re-send. A reconciliation job that queries Postmark by `metadata.idempotencyKey` to confirm-or-resend was scoped out of this branch — without it, ambiguous failures default to "treat as sent" (a missed retry rather than a duplicate, which is the safer default).

**Renewal-reminder cadence** — `renewal_reminder` ships with a single configurable `daysBefore` window. Industry norm is 30 / 7 / 1 day. Stage B's `af_clone_trigger_rule` makes the multi-window setup an authoring exercise; until then, founders can hit the REST API to clone the rule with different `daysBefore` values per copy.

---

*Last updated: 2026-05-05. Source code references throughout this document point at the state after commit `4cc9b34`.*
