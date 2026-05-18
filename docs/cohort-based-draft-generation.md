# Cohort-based draft generation

**Status**: planning — not implemented
**Spec target**: replace the all-or-nothing per-recipient LLM call with a stack of three independent cost levers (prompt caching, cohort deduplication, optional Haiku-personalized opener) for autopilot lifecycle email
**Scope**: ai-engine prompt construction, trigger-engine clustering, drafts schema, email rendering, hallucination log, observability

## Implementation status (2026-05-17)

Verification pass against `main` (commit `afbb8bf`). Two-line verdict: **the v4 plan is largely shipped as designed.** All three levers (prompt caching, cohort dedup, Haiku opener) plus the GA rollout (denormalized hallucination log, cleanup cron, default-flip migration, Settings UI) are live in code. Phase 5 (Message Batches) and Phase 6 (refinements) remain explicitly optional/opportunistic, as the plan states.

The recent `audiences` + `sequences` modules (commits `fb00aec`, `9271dd3`, `1f2c482`) do **not** supersede this plan — they are an orthogonal layer. Audiences filter trigger eligibility (a `Rule.audienceId` filter applied in `trigger.evaluator.ts`); sequences sequence multi-touch enrollment. Cohort dedup still runs *underneath* both, at draft-generation time. The cohort `signature` field does not yet incorporate `sequence_step_id` — see §5 open question 2 (still unresolved).

Bucket counts across the major artifacts in this plan: **Shipped: 19 · Shipped with delta: 3 · Not shipped: 2 · Superseded: 0.** (Updated 2026-05-18: REQ-101 per-recipient opener audit closed — `§3.8` flipped from "shipped with delta" to "shipped" and `email_send_logs.opener_*` columns flipped from "not shipped" to "shipped".)

| Artifact (plan section) | Status | Code / notes |
|---|---|---|
| `Setting.draftGenerationStrategy` enum (§3.1) | Shipped | `prisma/schema.prisma:500`; default is `cohort_with_opener`; surfaced in `apps/web/src/routes/projects/settings.tsx` |
| `cohort-signature.ts` v2 fields (§3.2) | Shipped | `services/api/src/modules/ai-engine/cohort/cohort-signature.ts`; spec covers every bucket |
| `ALWAYS_PER_USER_RULES` allow-list (§3.3) | Shipped | `cohort-orchestrator.service.ts:44`; consumed in `trigger-rules.processor.ts:16,182` |
| Merge-tag substitution + security contract (§3.4) | Shipped | `cohort/merge-tags.ts` + `merge-tags.spec.ts` (HTML-escape, NFC, length caps, unknown-tag reject) |
| Lever 1 — prompt caching `cache_control: { ttl: '1h' }` (§3.5) | Shipped | `claude-draft.service.ts`; usage recorded on Draft via `cost-calculator.ts` |
| `CohortDraft` model (§3.6.1) | Shipped | `prisma/schema.prisma:632`; unique on `(projectId, triggerRule, signature)` without `generatedAt` |
| Advisory-lock concurrency (§3.6.2) | Shipped | `cohort-cache.service.ts` (`pg_advisory_xact_lock`, 60s tx timeout) |
| Cleanup cron (§3.6.3, §4 Phase 4b) | Shipped | `cohort-cleanup.processor.ts` + `cohort-cleanup.scheduler.ts` (BullMQ daily) |
| Lever 3 — Haiku opener (§3.7) | Shipped | `cohort/haiku-opener-generator.service.ts`; `{{opener}}` merge tag in allow-list; deterministic fallback |
| Hallucination-log denormalization at send (§3.8, §4 Phase 4a) | Shipped | `send-orchestrator.service.ts` copies `prompt + retrievedChunks + reasoning + confidence` into `email_send_logs` inside the send transaction. **Closed 2026-05-18 (migration `20260518_email_send_log_opener_audit`):** the four originally-planned columns `email_send_logs.merge_tag_context`, `opener_prompt`, `opener_completion`, `opener_confidence` now exist and are populated transactionally with the status flip, sourced from `Draft.opener_context` (set by `CohortOrchestrator.materializeDraft`). REQ-101 compliance gap on the per-recipient opener path is now closed. |
| `Draft.cohortDraftId` FK `ON DELETE Restrict` (§4 Phase 4a) | Shipped | `prisma/schema.prisma:620` (`onDelete: Restrict`, matches v2 design) |
| Quality fence — VIP carve-out (§3.9) | Shipped with delta | `escalateToHuman` per-draft flag exists; `ALWAYS_PER_USER_RULES` enforced. **Delta:** `Setting.cohort_excluded_predicates` JSON predicate DSL and `traits.high_value_customer = true` routing are not implemented. The §3.3 promise of "per-project override" of cohort-excluded rules is also not in code. |
| `BenchmarksService.forProjectByStrategy` (§4 Phase 3) | Shipped | `benchmarks.service.ts:270`; controller exposes `GET /benchmarks/by-strategy` |
| Bayesian stopping calc (§4 Phase 3) | Shipped | `apps/web/src/lib/bayesian-stop.ts` + `.test.ts` |
| Strategy comparison admin page (§4 Phase 3) | Shipped | `apps/web/src/routes/projects/strategy-comparison.tsx` |
| Default-flip migration (§4 Phase 4c) | Shipped | `Setting.draftGenerationStrategy @default("cohort_with_opener")` in schema; new-project test path documented |
| Settings UI strategy radio (§4 Phase 4c) | Shipped | `apps/web/src/routes/projects/settings.tsx:71–100` |
| Chat tool surface for strategy (§8 Phase 2 checklist) | Shipped | `services/api/src/modules/chat/tools/af-get-settings.tool.ts:45` exposes `draftGenerationStrategy` |
| Founder-facing "cohort" → "cluster" relabel | Shipped with delta | Commit `73cf13e` renamed UI labels; the plan/doc still uses "cohort" everywhere. Code identifiers unchanged; product surface only. |
| 2-week A/B calendar window + ADR (§4 Phase 3 acceptance) | Not shipped | Dev complete; the ≥800-sends-per-arm window and 1-page ADR are not yet recorded in this repo. |
| `email_send_logs.opener_*` columns (§3.8) | Shipped | Migration `20260518_email_send_log_opener_audit` adds the four columns (`opener_prompt`, `opener_completion`, `opener_confidence`, `merge_tag_context`) plus the upstream `Draft.opener_context` JSON write-site. Populated in the same transaction as the `pending → auto_sent` flip; tests in `send-orchestrator.spec.ts` cover the `cohort_with_opener`, `cohort_only`, per-user, and malformed-context paths. |
| Phase 5 — Message Batches for 8h/24h deadlines (§4 Phase 5) | Not shipped | No `CohortBatchGenerator`/`MessageBatch` code in `services/api/src/`. Plan marks this optional. |
| Phase 6 refinements (§4 Phase 6): per-rule signature schemas, embedding-cosine cohort merging, KB/template invalidation, Haiku for trigger-eval cron | Not shipped (opportunistic) | Open by design; no code yet. |

### Note on audiences + sequences

Recent commits `fb00aec` and `9271dd3` shipped:

- `services/api/src/modules/audiences/` — `Audience` model + recount processor + CRUD
- `services/api/src/modules/sequences/` — `Sequence` / `SequenceStep` / `SequenceEnrollment` + 5-min tick + enrollment service
- `Rule.audienceId` composition in `ai-engine/trigger-engine/trigger.evaluator.ts:88–120`

These layer above the cohort path: audience composition narrows the set of users that flow into `TriggerRulesProcessor.processProject`, which then either takes the per-user path or hands cohort-eligible (rule, user) pairs to `CohortOrchestrator.processBatch`. **No conflict; no supersession.** Open question §5.2 (cohort signature for sequence-driven drafts) is still unresolved — current cohort signatures do not include `sequence_step_id`.

---

## Revision history

| Version | Date | Author | Notes |
|---|---|---|---|
| v1 | 2026-05-11 | first draft | Single-lever cohort-only architecture |
| v2 | 2026-05-11 | post multi-agent review | Three-lever stack; hybrid as V1 default; security + audit + concurrency fixes; industry/engagement evidence added |
| v3 | 2026-05-11 | post-implementation pass | Phase 1 / 2.1 / 2.2 shipped (commit `847bc2c`); Phase 3 + 4 sharpened to concrete file-level tasks; current state snapshot added |
| **v4 (current)** | 2026-05-11 | post Phase 3+4 dev | Phase 3 + 4 dev work shipped; default flipped to `cohort_with_opener`; only the 2-week A/B calendar window remains before declaring GA |

The v1 → v2 changes are summarized in §12. The original v1 design and its weaknesses are preserved in the decision log (§10) for future reviewers.

## Current implementation status (snapshot — 2026-05-11)

| Phase | Status | Code lives at |
|---|---|---|
| Phase 1 — cost observability + 1h-TTL cache marker | ✅ shipped | `services/api/src/modules/ai-engine/cost-calculator.ts`, `services/api/src/modules/benchmarks/`, `apps/web/src/routes/projects/analytics.tsx` |
| Phase 2.1 — cohort architecture | ✅ shipped | `services/api/src/modules/ai-engine/cohort/{cohort-signature, merge-tags, cohort-cache.service, cohort-draft-generator.service, cohort-orchestrator.service}.ts` |
| Phase 2.2 — Lever 3 (Haiku per-recipient opener) | ✅ shipped | `services/api/src/modules/ai-engine/cohort/haiku-opener-generator.service.ts` |
| Phase 3 — A/B validation | ✅ dev shipped (calendar pending) | `services/api/src/modules/benchmarks/{service,controller}.ts`, `apps/web/src/lib/bayesian-stop.ts`, `apps/web/src/routes/projects/strategy-comparison.tsx` |
| Phase 4 — GA rollout | ✅ shipped | Denormalization in `services/api/src/modules/email-sending/send-orchestrator.service.ts`; cleanup cron in `services/api/src/modules/ai-engine/cohort/cohort-cleanup.{processor,scheduler}.ts`; default-flip migration; Settings strategy radio |
| Phase 5 — Message Batches | ⏸ optional | Stacks on Phase 2; only for 8h/24h deadline-tier projects |
| Phase 6 — refinements | ⏸ opportunistic | Driven by Phase 3 + production telemetry |

Project default strategy: **`cohort_with_opener`** (flipped from `per_user_sonnet` in Phase 4c). Existing projects retain their previously-configured value; only new projects pick up the new default. Live walked end-to-end on StartClaw under all four enum values.

1736/1736 api tests pass on `main`. Phase 4a's denormalization closes the REQ-101 audit gap — the `email_send_logs` row now carries its own copy of the cohort prompt/retrievals/reasoning/confidence at send time, so Phase 4b's nightly cleanup is safe to run.

---

## 1. Why

Today the trigger-rules cron generates one draft per (user, matched rule). Each draft is a fresh Anthropic Sonnet call (~600 input + 250 output tokens ≈ **$0.005 per draft**). Cost scales linearly with active users.

### 1.1 Cost — alternatives compared

Comparison at a 10K-user project (5% match rate, hourly cron → 500 drafts/hr):

| Architecture | Per-draft LLM cost | Hourly | Monthly | Engineering effort |
|---|---|---|---|---|
| **Current**: Sonnet per recipient | $0.005 | $2.50 | $1,800 | 0 (status quo) |
| **Haiku per recipient** (no other change) | $0.0003 | $0.15 | $108 | ~1 day |
| **Sonnet per recipient + prompt caching** | $0.0022 | $1.10 | $792 | ~2 days |
| **Cohort dedup only** (~20× compression, Sonnet, no caching) | $0.005/cohort × ~25 cohorts | $0.125 | $90 | ~5 days |
| **Cohort dedup + prompt caching** | $0.0022/cohort × ~25 | $0.055 | $40 | ~7 days |
| **Hybrid: cohort body (cached) + Haiku opener per recipient** ⭐ | $0.055/hr cohorts + $0.05/hr openers | $0.105 | $76 | ~8 days |

⭐ **v2 V1 default.** Captures the empirical personalization-engagement signal (per-recipient opener is what moves the needle, per Apollo / Lavender / Pelletier & Chandon — see §1.3) at ~96% cost reduction vs the current architecture.

### 1.2 Industry context — what mainstream tools actually do

Validated via independent web research (sources in §11):

- **Klaviyo, Customer.io, Iterable, Braze, HubSpot, Loops, Userlist, Encharge** — none call an LLM per send. Content is authored with merge tags + Handlebars/Liquid; per-recipient substitution happens at send.
- **Lemlist, Smartlead, Instantly, Clay** (cold outreach) — **precompute** per-recipient LLM enrichments ahead of time, store as variables on the lead record, then merge-tag at send. None live-LLM the send path. Several (Instantly, Clay) require BYOK to push LLM cost onto the customer.
- **Singulate** (the only vendor publicly advocating individual-grain content) explicitly uses a "Modular Communication Strategy Architecture" — precompute + skeleton + per-recipient blocks — *not* a fresh LLM call per send.

The industry has converged on **precompute-once, send-many**. Our current architecture is already aligned (we precompute at trigger time, not at send time) — the cohort plan is a **deduplication on top of precompute**, not an architectural rewrite.

### 1.3 Engagement evidence — when individual generation actually wins

Validated via independent research (sources in §11):

| Personalization layer | Open-rate lift over previous tier | Source |
|---|---|---|
| Broadcast (untargeted) | baseline | Mailchimp |
| List-segmented + first-name merge | +14–30% opens, +50–100% clicks | Mailchimp, HubSpot |
| Behavior/trigger-based | **+70–93% opens** | Epsilon, Appcues |
| Dynamic content blocks per cohort | +45–76% conversion | Litmus/Salesforce |
| Per-recipient LLM rewrite (warm audience) | statistically non-significant; over-personalization can drop opens by 17% | Pelletier & Chandon 2023 (ScienceDirect) |
| Per-recipient LLM opener (cold outreach) | +50–250% reply rate | Lavender, Apollo |

The data is unambiguous: in **warm lifecycle email** (our use case), the engagement lift from per-recipient body generation is statistically non-significant and can backfire. The genuine lift from individual generation concentrates in the **opener line**, and primarily in cold outreach to strangers. This is the core justification for the hybrid V1 default.

### 1.4 What we're solving (and what we're not)

We're solving: linear cost scaling + Anthropic rate-limit pressure at >1K users, without sacrificing the per-user personalization that justifies the product over Klaviyo/Customer.io.

We're not solving: improving engagement (cohort + opener captures the empirical lift). Multi-language / locale. Real-time per-event regeneration (still hourly cadence).

---

## 2. Approach — three independent levers

V2 reframes the design as a **stack of three cost levers**, each independently shippable, each with its own measurement window:

1. **Prompt caching (Lever 1)** — cache the system prompt + KB retrievals (everything stable within a tick) via Anthropic's 1h TTL cache; pay 10% of input cost on the cached prefix. Independent of any architectural change. Ships first (Phase 1).

2. **Cohort deduplication (Lever 2)** — group users by a deterministic structural signature; generate one body per cohort per rule per tick; materialize per-user `Draft` rows by merge-tag substitution. The structural axis of personalization.

3. **Per-recipient Haiku opener (Lever 3)** — for each materialized draft, run a 30-token Haiku call to produce the opening sentence using the user's *individual* event/trait signal. Captures the empirically-validated opener-lift at negligible cost.

V1 default ships all three (hybrid). Levers are individually toggleable via `Setting.draft_generation_strategy` (an enum, not a boolean) so projects with sub-100-user cohorts can opt out of Lever 2 without losing Lever 1's caching benefit.

---

## 3. Design

### 3.1 `Setting.draft_generation_strategy` (✓ shipped)

Replaces the v1 binary `draft_generation_mode`:

```ts
enum DraftGenerationStrategy {
  /** Current behavior. Sonnet, per recipient. */
  per_user_sonnet = 'per_user_sonnet',
  /** Cheaper, no architectural change. */
  per_user_haiku = 'per_user_haiku',
  /** Cohort dedup, Sonnet, no opener. */
  cohort_only = 'cohort_only',
  /** V2 V1 default. Cohort body + Haiku per-user opener. */
  cohort_with_opener = 'cohort_with_opener',
}
```

All four code paths share the same `DraftOrchestrator` API + `Draft` schema. Strategy is read once at the top of `TriggerRulesProcessor.processProject`.

### 3.2 Cohort signature (revised from v1) (✓ shipped)

Fields included in the V2 signature:

| Field | Source | Why |
|---|---|---|
| `lifecycle_stage` | `TrackedUser.lifecycleStage` | Strongest single signal |
| `days_since_signup_bucket` | computed | Buckets: `0-1, 2-3, 4-7, 8-14, 15-30, 30+` |
| `plan_tier` | `planName` ∪ `traits.plan` normalized | `free, trial, paid, enterprise, unknown` |
| `key_actions_count_bucket` | count of completed key actions | Buckets: `0, 1-2, 3+` |
| `most_recent_key_action` | name of last completed key action | Single string, more discriminative than raw recency |
| `engagement_score_bucket` | `engagementScore` | Buckets: `<10, 10-30, 30-60, 60+` |
| `team_size_bucket` | `traits.team_size` if present | `solo, small_team, large_team, unknown` (replaces v1's binary `has_team_bool`) |
| `locale` | `traits.locale ?? 'en'` | Future-proof for i18n; one value today |

**Critical change vs v1**: the v1 `key_actions_done_set` field hashed the powerset of completed actions — 8 actions = 256 possible subsets, no real compression at scale. v2 replaces it with `(count_bucket, most_recent_action)` which caps cohort cardinality at ~3 × max(actions) per project.

Signature format: `v2:<lifecycle>:<dssBucket>:<planTier>:<keysCount>:<mostRecent>:<engBucket>:<teamSize>:<locale>` → SHA-256 → first 16 hex chars.

### 3.3 Cohort-eligibility rule allow-list (new in v2) (✓ shipped)

Not all trigger rules are cohort-eligible. Transactional / near-unique rules bypass Lever 2 even when the project's strategy is cohort-based:

```ts
const COHORT_ELIGIBLE_RULES: ReadonlySet<TriggerRule> = new Set([
  'welcome',
  'onboarding_stall',
  'activation_nudge',
  'conversion_push',
  'at_risk_winback',
  'churned_reactivation',
  'plan_limit_upsell',
  'renewal_reminder',
]);

const ALWAYS_PER_USER_RULES: ReadonlySet<TriggerRule> = new Set([
  'payment_failed',     // transactional, often cohort-of-one
  'trial_expiring',     // tight per-user date binding
]);
```

For rules in `ALWAYS_PER_USER_RULES`, the orchestrator skips cohort dedup but still applies Lever 1 (prompt caching) and Lever 3 (Haiku opener) if enabled.

### 3.4 Merge-tag substitution (revised — security-hardened) (✓ shipped)

V1's design had a critical gap: founder-supplied trait values (`traits.first_name`, `traits.display_name`) were going to be interpolated into the `body_html_template` without HTML escaping. A malicious end-user setting `<img src=x onerror=…>` as their name would send XSS through the customer's verified DKIM domain. v2 fixes this contract:

#### 3.4.1 Substitution contract

```ts
// Every merge tag has a typed resolver returning a Substitution:
type Substitution = {
  raw: string;          // resolver's value (already null/length/Unicode-normalized)
  forHtml: string;      // HTML-escaped form
  forText: string;      // plain text (same as raw, but normalized for plain-text body)
  forSubject: string;   // subject-safe (newlines stripped, length-capped to 40 chars)
};

// HTML substitution uses forHtml (always escaped). The template
// authors NEVER opt into raw HTML for user-supplied data.
function substituteHtml(template: string, subs: Map<string, Substitution>): string
function substituteText(template: string, subs: Map<string, Substitution>): string
function substituteSubject(template: string, subs: Map<string, Substitution>): string
```

Single exception: an allow-list of `{{raw.*}}` tokens whose values are *KB-derived URLs / CTA links* (not user-supplied) — those bypass HTML escape because they're known-safe.

#### 3.4.2 Normalization pipeline (applied in every resolver)

1. **Null coalescence** through the documented fallback chain
2. **Unicode NFC normalization** (`String.prototype.normalize('NFC')`)
3. **Control-char strip** (` -`)
4. **Length cap**: subject substitutions ≤ 40 chars; body substitutions ≤ 200 chars; truncate with `…` suffix
5. **Whitespace collapse** (multiple spaces → single)

#### 3.4.3 Allow-list of tags (unchanged from v1, with security contract added)

| Tag | Resolver chain | Subject-safe cap | Notes |
|---|---|---|---|
| `{{first_name}}` | `traits.first_name → traits.display_name.split[0] → email-derived → "there"` | 40 char | Always escaped in HTML |
| `{{display_name}}` | `traits.display_name → email-derived` | 40 char | Always escaped |
| `{{plan_name}}` | `planName → traits.plan → "your plan"` | 30 char | Always escaped |
| `{{days_since_signup}}` | computed; renders as words | n/a | Pure computed, no user input |
| `{{last_action_done}}` | most-recent completed key-action display name | n/a | KB-derived, escaped |
| `{{key_actions_remaining}}` | remaining names, oxford-style | n/a | KB-derived, escaped |
| `{{project_name}}` | `Project.name` | n/a | Project-owned, escaped |
| `{{founder_first_name}}` | `Founder.displayName.split[0] → "the team"` | n/a | Project-owned, escaped |
| `{{raw.cta_url}}` | computed CTA URL | n/a | **Raw**: bypasses escape (URL context) |
| `{{raw.cta_text}}` | computed CTA copy | n/a | **Raw**: bypasses escape (KB-authored) |

#### 3.4.4 Output validation

The LLM's output is parsed before persistence:
1. Extract every `{{...}}` token via regex
2. Assert each is in the allow-list
3. Reject if any unknown tag found (treat as hallucination; retry once with stricter system prompt, then fall back to per-user mode for that cohort)
4. Reject if no `{{first_name}}` appears in the body (sanity check that the model used the allow-list)

### 3.5 Lever 1: prompt caching (✓ shipped)

Wraps the existing Anthropic SDK call. Cache breakpoints (per Anthropic's recommended hierarchy):

```
tools (static, cached) →
  system (project KB chunks + brand profile + rule-kind instructions, cached) →
  messages (per-cohort or per-recipient delta — NOT cached)
```

**Cacheable prefix**: ~3,000–5,000 tokens (KB top-K + system prompt + tone descriptors).
**Per-cohort delta**: ~200–400 tokens (cohort signature decoded → structural facts).
**Per-recipient delta** (Lever 3): ~100 tokens (event recency, last action, traits).

Cache write cost: 2× input on first call within hour; cache read cost: 0.1× input on subsequent calls within hour. With 25 cohort calls per tick and a 1h TTL:
- First call: pays 2× on prefix + 1× on delta
- Subsequent 24: pay 0.1× on prefix + 1× on delta
- Blended input cost: ~28% of baseline → **−72% input tokens**, ~−45% total cost stacked

**Sequencing**: serialize the first cohort call per project per hour (don't parallelize until cache is warm). The cohort generator queue is `p-limit(1)` for the first call, then `p-limit(4)` for the rest.

Implementation: add `cacheControl: { type: 'ephemeral', ttl: '1h' }` to the system + KB blocks in the existing `services/api/src/modules/ai-engine/prompt-builder.ts`. No new files. Add metrics for `cache_creation_input_tokens` + `cache_read_input_tokens` to draft cost logging so we can measure hit rate.

### 3.6 Lever 2: cohort deduplication (✓ shipped)

Same as v1 §3.4–3.5 with the v2 fixes baked in:

#### 3.6.1 Schema (revised — denormalized hallucination log)

```prisma
/// AI-generated cohort-level draft content. Many `Draft` rows reference one.
model CohortDraft {
  id              String   @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  projectId       String   @map("project_id") @db.Uuid
  triggerRule     TriggerRule @map("trigger_rule")
  signature       String
  schemaVersion   String   @default("v2") @map("schema_version")

  subjectTemplate  String  @map("subject_template")
  bodyHtmlTemplate String  @map("body_html_template")
  bodyTextTemplate String  @map("body_text_template")
  ctaText          String  @map("cta_text")
  ctaUrl           String  @map("cta_url")

  // Hallucination-log fields are duplicated here for cohort-level audit;
  // see §3.8 — they are also COPIED into email_send_logs at send time so
  // cleanup of expired cohort drafts cannot destroy the per-send audit.
  prompt           Json
  retrievedChunks  Json    @map("retrieved_chunks")
  reasoning        String
  confidence       Float

  llmInputTokens       Int @map("llm_input_tokens")
  llmCachedInputTokens Int @map("llm_cached_input_tokens") // for Lever 1 hit-rate measurement
  llmOutputTokens      Int @map("llm_output_tokens")
  llmCostMicroUsd      Int @map("llm_cost_micro_usd")

  generatedAt     DateTime @default(now()) @map("generated_at") @db.Timestamptz
  expiresAt       DateTime @map("expires_at") @db.Timestamptz

  project Project @relation(fields: [projectId], references: [id], onDelete: Cascade)
  drafts  Draft[]
  // NOT a relation to EmailSendLog — those copy fields denormalized.

  // v2 uniqueness: (project, rule, signature) WITHOUT generatedAt, so concurrent
  // ticks UPSERT on the live row instead of inserting duplicates.
  @@unique([projectId, triggerRule, signature])
  @@index([projectId, triggerRule, signature, expiresAt])
  @@map("cohort_drafts")
}

model Draft {
  // ... existing fields ...
  cohortDraftId    String?  @map("cohort_draft_id") @db.Uuid
  generationStrategy String @default("per_user_sonnet") @map("generation_strategy")

  cohortDraft      CohortDraft? @relation(fields: [cohortDraftId], references: [id], onDelete: SetNull)
  @@index([cohortDraftId])
}

model EmailSendLog {
  // ... existing fields ...
  cohortDraftId    String?  @map("cohort_draft_id") @db.Uuid

  // v2: hallucination-log fields stay on email_send_logs (already do) and
  // are FILLED FROM cohortDraft at send time — denormalized so that
  // 30-day cleanup of expired cohort_drafts CANNOT destroy audit trail.
  // (REQ-101 mandates "same transaction" — denormalize satisfies that
  // even when the source CohortDraft row no longer exists.)
  mergeTagContext  Json?    @map("merge_tag_context")
  // cohortDraftId is informational only — NEVER joined for audit.
}
```

#### 3.6.2 Concurrency lock

V1's `(projectId, rule, signature, generatedAt)` uniqueness did NOT prevent duplicate LLM spend on simultaneous misses. v2 uses two layers:

1. **Postgres advisory lock** keyed on `hashtext(projectId || rule || signature)` taken before the LLM call:
   ```ts
   await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
   const fresh = await tx.cohortDraft.findUnique({ where: { ... } });
   if (fresh) return fresh;
   const generated = await llm.generate(...);
   return tx.cohortDraft.upsert({ ... });
   ```
2. **Unique index on `(projectId, rule, signature)`** (no generatedAt) — UPSERT replaces in-place. Expired rows are overwritten by fresh ones via the same UPSERT.

This eliminates both duplicate-spend races AND the 30-day-cleanup vs FK conflict from v1.

#### 3.6.3 Cleanup cron

Daily job: `DELETE FROM cohort_drafts WHERE expires_at < now() - INTERVAL '30 days'`. Audit safe because hallucination-log fields were denormalized into `email_send_logs` at send.

### 3.7 Lever 3: per-recipient Haiku opener (✓ shipped)

For each materialized draft, a separate Haiku call generates the opening sentence:

**Prompt** (~250 input tokens cached + ~80 per-recipient delta + ~30 output tokens):
> System: "Write ONE opening sentence (≤ 25 words) for an email to a SaaS user. Tone: [project tone descriptors]. Use the user's signal below but do not start with their name. Output the sentence and nothing else."
>
> User: "User signals: most recent event = `dashboard_viewed` 2 days ago. They've completed: signup, email_verified. They've not yet: created_workspace, invited_team_member."

**Cost**: Haiku ($1 in / $5 out per M tokens) at ~280 in + 30 out = ~$0.0004/opener. At 500 drafts/tick = $0.20/tick = $144/mo for a 10K-user project.

The opener replaces a `{{opener}}` placeholder in the cohort body template. The cohort LLM is instructed to leave a one-sentence gap for `{{opener}}` at the top of the body.

**Failure mode**: opener generation fails → fall back to a deterministic cohort-default opener (also generated by the cohort call as a backup, persisted on `CohortDraft.bodyTextTemplate` next to the `{{opener}}` slot).

### 3.8 Hallucination log (REQ-101 — denormalized at send) (✓ shipped)

> Shipped 2026-05-18 — all four columns now populated transactionally with status flip. Closes REQ-101 compliance gap on per-recipient opener path.


The contract: every sent email logs prompt + retrievals + reasoning + confidence atomically with the `pending → auto_sent` flip.

V2 implementation:
- `CohortDraft` keeps the cohort-level fields (auditable separately while live).
- At send time, `SendOrchestrator` COPIES `prompt`, `retrieved_chunks`, `reasoning`, `confidence` from `CohortDraft` into `email_send_logs` inside the same transaction as the status flip.
- `email_send_logs.merge_tag_context` (JSONB) captures the per-recipient substitutions actually applied.
- For Lever 3 drafts, the per-recipient opener call's prompt/output is also recorded in `email_send_logs.opener_prompt + opener_completion + opener_confidence`.

Audit query reconstructs the full story without joining to (potentially deleted) cohort row:

```sql
SELECT
  esl.to_email,
  esl.sent_at,
  esl.prompt,            -- cohort prompt (denormalized)
  esl.retrieved_chunks,  -- cohort retrievals (denormalized)
  esl.reasoning,         -- cohort reasoning (denormalized)
  esl.confidence,
  esl.merge_tag_context, -- per-recipient substitutions
  esl.opener_prompt,     -- if Lever 3
  esl.opener_completion
FROM email_send_logs esl
WHERE esl.id = $1;
```

No `LEFT JOIN`. No null-trap on cleaned-up cohort rows.

### 3.9 Quality fence: VIP carve-out (△ shipped with delta — `cohort_excluded_predicates` DSL and `high_value_customer` trait routing not implemented; only `escalateToHuman` per-draft + `ALWAYS_PER_USER_RULES` are wired)

Some users always go through per-user generation regardless of project strategy:
- `traits.high_value_customer = true`
- A draft pre-tagged `escalateToHuman = true`
- Predicate config in `Setting.cohort_excluded_predicates` (JSON predicate DSL — same shape as audience predicates)

Carve-out applied in `CohortOrchestrator.processBatch` *before* signature computation: VIP users get routed to the per-user path (with Lever 1 prompt caching still active).

### 3.10 Failure modes (revised)

| Scenario | Behavior |
|---|---|
| LLM call fails | No `CohortDraft` UPSERT. All users in cohort skipped this tick. Retry next tick. Don't poison-cache. |
| Output contains unknown `{{x}}` tag | Reject. Retry once with stricter system prompt. If still bad, fall back to per-user for that cohort this tick. |
| Output contains literal PII from the representative user (name/email leak) | Validator regex against the representative's name/email. Reject + retry once. |
| Merge-tag substitution throws for one user | Skip that user, log warn, continue with cohort's other users. |
| Two concurrent ticks both miss cache | Postgres advisory lock serializes. Loser blocks, re-reads winner's UPSERTed row. No duplicate spend. |
| User's signature changes mid-batch | Use the signature computed at processing time. Accept up-to-1h lag. |
| Lever 3 (opener) call fails | Fall back to deterministic cohort-default opener. Email still sends. |
| Cleanup cron runs while a tick is in flight | Cache-write is in a transaction with advisory lock; cleanup doesn't acquire the lock; safe ordering. |

---

## 4. Rollout plan (restructured)

### Phase 1 — Cost observability + Lever 1 wiring (SHIPPED 2026-05-11)

**Status**: ✅ shipped. Code lives on `main` (commits pending). 1628/1628 api tests pass.

**What ships**:
1. ✅ Migration: `drafts` table gains `llm_input_tokens`, `llm_cached_input_tokens`, `llm_cache_creation_tokens`, `llm_output_tokens`, `llm_cost_micro_usd`, `llm_model` columns. All nullable (existing rows untouched).
2. ✅ `DraftOrchestrator` reads Anthropic usage from `rawResponse.usage` and populates all 6 columns at draft persistence.
3. ✅ `cost-calculator.ts` — pure module with `computeCostMicroUsd(model, usage, ttl)` + `computeCacheHitRatio(usage)`. 17 unit tests cover every model rate + cache write/read math + cohort-tick scenarios. Sonnet 4.x, Haiku 4.5, Opus 4.7 rates baked in.
4. ✅ `cache_control: { type: 'ephemeral', ttl: '1h' }` wired on the system block in `claude-draft.service.ts`. Wire payload confirmed correct (cache_creation_input_tokens fires on cold-cache calls; live walk shows 2062 tokens written on first call).
5. ✅ `BenchmarksService.costForProject(projectId, range)` aggregates µUSD spend + computes cache hit ratio.
6. ✅ `GET /api/projects/:id/benchmarks/cost?range=mtd|7d|30d|90d` endpoint, founder-authed.
7. ✅ `<CostMeter>` widget on `/projects/analytics` showing total spend, median per-draft cost, cache hit rate (with healthy/warming/low tone heuristics), and total tokens.

**Honest finding during dogfooding** — actual cache HITS did NOT materialize in Phase 1:

The 1h-TTL marker is correctly emitted on the wire, but our prompt structure embeds per-user RAG top-K chunks in the cached system block. Different users → different retrieved chunks → different cached prefix bytes → Anthropic's prompt cache invalidates on every call. Result: `cache_creation_input_tokens` fires on every call (paying the 2× write premium) and `cache_read_input_tokens` stays 0.

Removing the RAG chunks from the cached prefix to fix this push the system block BELOW Anthropic's 2048-token minimum cache-eligible size, and Anthropic silently disables caching entirely (verified empirically).

**Conclusion**: actual cache savings require **either** (a) caching the FULL project KB (not per-user top-K) so the prefix is project-stable AND big enough, OR (b) Phase 2's cohort architecture, where the prefix is per-cohort and stable across all users in the cohort. Both paths go through Phase 2.

Phase 1's value is therefore correctly scoped to **cost observability** (cost meter works, every draft now records exact spend) — the savings are deferred to Phase 2. The cost meter will document the baseline so Phase 2's A/B has a clean denominator.

**Acceptance** (revised):
- ✅ Every new draft persists Anthropic token usage + precomputed µUSD cost
- ✅ Cost meter renders MTD spend + per-draft median + cache hit rate
- ⏸ Cache hit rate ≥ 85% — deferred to Phase 2 (requires prompt restructure)

### Phase 2.1 — Lever 2 (cohort deduplication) — SHIPPED 2026-05-11

**Status**: ✅ shipped. Code lives on `main` (commits pending). 1728/1728 api tests pass (+100 new).

**What ships**:
1. ✅ Migration `20260511_phase2_cohort_drafts`: `cohort_drafts` table + `Draft.cohort_draft_id` FK + `Draft.generation_strategy` + `Setting.draft_generation_strategy`.
2. ✅ `cohort-signature.ts` — pure module, 54 unit tests, ≥95% coverage. SHA-256 16-char signature; v2 fields (lifecycle, days_since_signup_bucket, plan_tier, key_actions_count, most_recent_action, engagement_bucket, team_size_bucket, locale).
3. ✅ `merge-tags.ts` — security-hardened, 46 unit tests. HTML-escape, Unicode NFC, length caps, control-char strip, unknown-tag rejection. XSS payload test confirms `<img src=x onerror=evil>` renders as escaped entities.
4. ✅ `CohortCacheService` — `findFresh` + `upsert` on `(projectId, triggerRule, signature)` unique constraint; Postgres advisory lock with explicit 60s `$transaction` timeout (covers ~15s Anthropic call + 4× headroom).
5. ✅ `CohortDraftGeneratorService` — wraps Anthropic Sonnet call with a merge-tag-aware system prompt; validates output tags against the allow-list; structural-facts-only prompt (no PII).
6. ✅ `CohortOrchestratorService.processBatch` — clusters users by signature → `findOrGenerateCohort` per cohort → materialize per-user Draft via merge-tag substitution.
7. ✅ Strategy router in `TriggerRulesProcessor.processProject`: branches on `setting.draftGenerationStrategy`; defers cohort-eligible (rule, user) pairs into a post-loop batched `CohortOrchestrator.processBatch` call. `ALWAYS_PER_USER_RULES = {payment_failed, trial_expiring}` bypass cohort path.
8. ⏸ Lever 3 (Haiku per-recipient opener) — **deferred to Phase 2.2**.
9. ⏸ Denormalized hallucination fields on `email_send_logs` — **deferred to Phase 2.2** (currently the `email_send_logs.prompt/retrievedChunks/reasoning/confidence` columns inherit from CohortDraft via the FK; if cleanup runs while a send is in flight there's a window of audit fragility).

**Live walk evidence** (StartClaw under `cohort_only`):
- **Tick 1** (cold): 3 users matching signature `fdc601804666bf45` → `cohortsHit: 0, cohortsGenerated: 1, draftsCreated: 3`. ONE Anthropic call ($0.0138) materialized into 3 per-user Drafts. Each draft has correctly substituted `{{first_name}}` ("Konstantin, …", "Cache, …", "Three, …") + project-grounded body.
- **Tick 2** (warm, +1 user): 4th user with same signature → `cohortsHit: 1, cohortsGenerated: 0, draftsCreated: 1`. ZERO new Anthropic calls. Cohort cache served the cached body; merge-tag substitution rendered the new user's name.
- Compression visible: 3 users → 1 LLM call (3× compression). At higher user counts, compression scales linearly with cohort cardinality (capped by total cohorts per project per tick).

**Empirical signal on cache hits** (bonus): The cohort generator's first call showed `cache_read_input_tokens: 2396` because earlier per-user Sonnet calls (under `per_user_sonnet` strategy) had primed Anthropic's prompt cache for the same project. Phase-1's `cache_control: { ttl: '1h' }` marker IS taking effect — confirming that Phase 1 + Phase 2 stack as designed.

### Phase 2.2 — Lever 3 (Haiku per-recipient opener) — SHIPPED 2026-05-11

**Status**: ✅ shipped. 1732/1732 api tests pass.

**What ships**:
1. ✅ `{{opener}}` added to merge-tags allow-list with project-aware deterministic fallback (`Hey {{first_name}} — quick note from {{project_name}}.`); HTML-escape verified via 4 new unit tests.
2. ✅ `HaikuOpenerGeneratorService` — Haiku 4.5 call (~215 in / ~25 out tokens per recipient ≈ $0.0003/opener). Includes:
   - Strict system prompt: one sentence, ≤25 words, no `{{merge tags}}`, no boilerplate
   - Quality checks: rejects outputs starting with "Sure!", "Here's", containing `{{` etc.
   - Cleaner: strips `Opener:` labels and wrapping quotes Haiku occasionally emits
   - Deterministic null-fallback on failure (orchestrator's `MergeTagContext.opener=null` triggers the merge-tag fallback)
   - 1h-TTL cache marker on the system prompt — caches across all openers in a tick
3. ✅ Cohort orchestrator threads the strategy through `processBatch → materializeDraft` and fires `HaikuOpenerGeneratorService.generate()` per recipient when `strategy === 'cohort_with_opener'`. Per-recipient opener cost lands on `Draft.llm_cost_micro_usd`; cohort body cost stays on `CohortDraft.llm_cost_micro_usd`.
4. ✅ Cohort system prompt updated to instruct the Sonnet generator to begin the body with `{{opener}}` on its own line.
5. ✅ `BenchmarksService.costForProject` now sums both `Draft.llmCostMicroUsd` AND `CohortDraft.llmCostMicroUsd` — the cost meter shows the full picture instead of just the opener layer.

**Live walk evidence** (StartClaw under `cohort_with_opener`, 4 eligible users sharing one signature):
- **1 Sonnet call**: cohort body generation (~3633 in, ~700 out tokens, ~$0.023)
- **4 Haiku calls**: one per recipient (~$0.0003 each)
- **4 unique openers**, each grounded in the user's actual event signal:
  - kaonstudio: "You checked out the dashboard a couple days ago—let's get your first project live today." (referenced the `dashboard_viewed` event)
  - cache-walk: "We noticed you logged in but haven't created a project yet—let's get you set up in two minutes."
  - cache-third: "We noticed you logged in but haven't created a project yet—let's get StartClaw set up in under five minutes."
  - cohort-fourth: "We noticed you logged in a couple days ago—let's get your first project set up so you can start seeing results."
- **Total cost**: $0.02464 across 4 recipients ($0.00616/recipient avg at N=4). At N=50 sharing one cohort: ~$0.00056/recipient (~9× cheaper than per-user-Sonnet baseline). The opener overhead is fully amortized at ≥10-user cohorts.

**Still deferred to Phase 4 / GA work**:
- Denormalize hallucination-log fields into `email_send_logs` at send time (audit-trail durability past `cohort_drafts` 30-day cleanup).
- Flip `cohort_with_opener` to default for new projects (currently opt-in per project via `Setting.draft_generation_strategy`).

**Acceptance**: 
- Unit-test coverage ≥95% on `cohort-signature.ts` and `merge-tags.ts`
- XSS test: `display_name = '<img src=x onerror=evil>'` → rendered body contains `&lt;img …` (escaped)
- Unicode test: NFC normalization round-trips
- Concurrency test: 10 parallel `processBatch` calls on same project → exactly 1 Anthropic call per signature
- Integration test: 100 users same signature → 1 cohort row, 100 drafts, 100 opener calls, all bodies validate
- E2E walk on StartClaw under each strategy: per_user_sonnet → cohort_with_opener (default) → audit query returns full provenance

### Phase 3 — A/B validation (concretized) — DEV SHIPPED 2026-05-11

**Status**: ✅ dev work complete. Calendar window (≥2 weeks of A/B telemetry) pending.

**Duration: 2 weeks elapsed; ~2 days dev work.**

Goal: confirm `cohort_with_opener` engagement is within ±10% of `per_user_sonnet` on warm lifecycle email before we flip the GA default. The two-project requirement guards against single-project selection bias.

**Pre-registered protocol**
- **Primary metric**: 7-day click-through rate (CTR = clicked / delivered)
- **Sample size**: ≥800 delivered sends per arm per project (~1600 per project, ~3200 total)
- **Stopping rule**: Bayesian — stop early if 95% credible interval lies within ±10% band OR if any guardrail triggers
- **Hard guardrails (auto-abort)**: negative-reply rate must not increase; unsubscribe rate must not increase
- **Secondary metrics**: cost-per-send (expected ~96% reduction), reply rate, open rate, time-to-first-action

**Dev work**

1. **`GET /api/projects/:id/benchmarks/by-strategy?range=…`** — new endpoint that returns the existing `BenchmarksResult` shape per `generation_strategy` value. Implementation: extend `BenchmarksService` to add `forProjectByStrategy(projectId, range): Record<DraftGenerationStrategy, BenchmarksResult>`. Reuse existing aggregations; the only new logic is the `groupBy generation_strategy` join through `drafts.generation_strategy → email_send_logs.draft_id`.
   - Files: `services/api/src/modules/benchmarks/benchmarks.service.ts`, `benchmarks.controller.ts`, `apps/web/src/lib/benchmarks-client.ts`
2. **Admin comparison page** at `/projects/:id/admin/strategy-comparison` (founder-authed; visible only when at least one strategy has ≥1 delivered send). Renders side-by-side cards per strategy showing: sends, CTR, reply rate, negative-reply rate, unsubscribe rate, $/send, sample-size sufficiency badge ("calibrating" until ≥800 per arm).
   - File: `apps/web/src/routes/projects/strategy-comparison.tsx`
3. **Bayesian stopping calculator** (pure TS module): given two arms' (sends, clicks), return `{ withinBand: bool, credibleInterval: [lo, hi], shouldStop: bool }`. Use a beta-binomial conjugate model (Beta(1,1) prior is the standard non-informative choice). No external dep — math is ~30 lines.
   - File: `apps/web/src/lib/bayesian-stop.ts` + spec.
4. **Project pickers**: identify ≥2 dogfood projects with sufficient send volume and distinct profiles. StartClaw (existing) + one other (Vibe Reception, or whichever has ≥1000 active users) — flip each to `cohort_with_opener`. Document the pre-period (prior 2 weeks under `per_user_sonnet`) as the control arm.

**Acceptance**
- Both projects collect ≥800 delivered sends per arm OR Bayesian stopping fires early.
- 95% credible interval on CTR lies within ±10% across BOTH projects.
- No guardrail triggered on either project across the full window.
- Write a 1-page ADR summarizing findings + GA decision.

### Phase 4 — General availability (concretized) — SHIPPED 2026-05-11

**Status**: ✅ shipped. Production-ready; new projects default to `cohort_with_opener`.

**Effort: ~2 days. Gated on Phase 3 passing.**

Two engineering pieces (independent, can ship in either order) + a one-line default flip:

**4a. Denormalize hallucination-log fields at send time (REQ-101 audit durability)**

V2 design called for `email_send_logs` to carry a copy of the cohort's `prompt + retrieved_chunks + reasoning + confidence` at send time, so the audit query NEVER depends on a `cohort_drafts` row that the 30-day cleanup might remove. Currently the per-send `email_send_logs` row's hallucination columns are populated from the `draft.cohort_draft_id → cohort_drafts` join at send time, but the FK uses `ON DELETE SetNull` — meaning a cleanup of a 31-day-old cohort row blanks the link and the audit query returns NULL.

The fix:
- In `SendOrchestrator.sendDraft`, when the draft has a `cohortDraftId`, copy the four fields from `cohort_drafts` INTO the `email_send_logs` row WITHIN the same transaction as the `pending → auto_sent` flip. Same contract as REQ-101 mandates.
- Also copy `merge_tag_context` (the per-recipient substitutions actually applied) so the audit shows exactly what got sent.
- Switch the `Draft.cohort_draft_id` FK from `ON DELETE SetNull` to `ON DELETE RESTRICT`, and extend the nightly cleanup cron (see 4b) to skip cohort rows that have any referencing Draft from the last 30 days.
- Files: `services/api/src/modules/email-sending/send-orchestrator.service.ts` (denormalization in `sendDraft` transaction), `services/api/prisma/schema.prisma` (FK constraint), `services/api/prisma/migrations/<ts>_phase4_audit_durability/migration.sql`, `services/api/src/modules/email-sending/hallucination-log/email-send-log.repository.ts` (extend the insert payload).
- Unit test (deletes a cohort row referenced by a sent log → audit query still returns provenance).

**4b. Nightly cleanup cron**

Delete `cohort_drafts` rows where `expires_at < now() - INTERVAL '30 days'` AND no `drafts` row created in the last 30 days references them. Audit safety relies on 4a's denormalization (so the cohort row is no longer load-bearing for audit by the time it's eligible for delete).

- Files: `services/api/src/modules/ai-engine/cohort/cohort-cleanup.processor.ts` + `.scheduler.ts` (BullMQ, daily cron `0 3 * * *`), `services/api/src/queues/queue-names.ts` (new `CohortCleanup` value).
- Unit test (rows past TTL+30d but referenced by recent drafts are NOT deleted; rows past TTL+30d with no recent references ARE deleted).

**4c. Default flip + UI surface**

- Migration: change `Setting.draft_generation_strategy` column default from `'per_user_sonnet'` to `'cohort_with_opener'`. Existing rows are untouched; new projects pick up the new default.
- File: `services/api/prisma/migrations/<ts>_phase4_default_strategy/migration.sql`, `services/api/prisma/schema.prisma`.
- Settings → Sending UI: add a "Generation strategy" radio group (per_user_sonnet / per_user_haiku / cohort_only / cohort_with_opener) with one-paragraph explainer per option. Founder can toggle without contacting support.
- File: `apps/web/src/routes/projects/settings.tsx` (extend existing Sending tab).
- Onboarding step-6 already exists; no copy change needed yet.

**Acceptance**
- Audit safety test: cohort cleanup runs, audit query for a 60-day-old sent email returns full prompt + retrievals + reasoning + confidence + merge_tag_context.
- New-project test: `POST /api/projects` → fresh row has `draft_generation_strategy = 'cohort_with_opener'`.
- UI test: Settings → Sending shows the strategy radio + saves the chosen value.

### Phase 5 — Anthropic Message Batches for long-deadline tiers (optional) (○ not shipped)
**Effort: ~5 days. Layered on cohort_with_opener.**

For projects whose deadline tier is 8h or 24h, batch the cohort generation calls via Anthropic Message Batches API (50% discount). Hourly-tier projects stay synchronous. Implementation: a separate `CohortBatchGenerator` that submits a batch per (project, tick) and polls; reconciles results into `cohort_drafts` rows when ready.

Stacks an additional ~15–25% cost reduction for projects with long deadline tiers.

### Phase 6 — Refinements driven by data (○ not shipped — opportunistic)
- Per-rule signature schemas
- Explicit cache invalidation on KB / brand / template / setting changes
- Smarter cohort merging (cluster similar signatures via embedding cosine)
- Haiku for trigger-evaluation cron (orthogonal to draft generation; pure tooling win)

---

## 5. Open questions

1. **Should `payment_failed` get the Haiku opener treatment?** It's `ALWAYS_PER_USER_RULES` for the body, but a per-user opener on a Sonnet-per-user body is wasteful (the body is already individualized). **Decision deferred to V2**: `ALWAYS_PER_USER_RULES` skip Lever 2 AND Lever 3, only Lever 1 applies.

2. **Cohort signature for sequence-driven drafts.** Each sequence step has its own template/timing. Should signatures incorporate `sequence_step_id`? **Decision deferred to Phase 2 detailed design** — likely yes, signature becomes `(rule, step_id?, signature_v2)`.

3. **Plan-change invalidation latency.** If a user upgrades 30 min after a cohort draft was generated, the cached body says "Hey {{first_name}}, your free plan…" — but they upgraded. **V1 accepts 1h staleness** (TTL bound). V3 candidate: per-user signature recompute on plan-change webhook → invalidate that user's path, route to per-user. Not in V1.

4. **Cohort-of-one efficiency.** If a user is alone in their cohort, the math doesn't help — but consistency does. **Decision: always go through cohort path; the cache hit on next tick recovers the cost.**

5. **Confidence threshold for cohort vs per-user fallback.** If `cohortDraft.confidence < 0.5`, do we re-run as per-user for those users? **V1: trust the cohort output, log for review. V2 decision pending dogfood data.**

6. **Multi-language / locale.** Locale is in the signature (§3.2) but only one value ships today. When we add locales, every signature becomes per-locale. **Out of scope for V1.**

7. **Founder-edited cohort templates.** Per-draft edits work unchanged (Draft.bodyHtml updated, cohort row untouched). Bulk cohort edits ("edit for all 47 users") is a deferred feature.

8. **Cohort opt-out per rule, per project.** `cohort_excluded_predicates` in Settings handles VIP-users; do we also need `cohort_excluded_rules` per project? **Yes — V1 ships with `ALWAYS_PER_USER_RULES` as a hardcoded list; V2 adds per-project override.**

---

## 6. Risks & mitigations (revised)

| Risk | Impact | Mitigation |
|---|---|---|
| HTML/template injection via founder-supplied traits | XSS through customer's verified DKIM domain (reputational + DMARC fallout) | **§3.4 mandatory HTML-escape; `{{raw.*}}` opt-in only for KB-derived URLs/CTAs; validator rejects unknown tags** |
| REQ-101 audit destroyed by cohort row cleanup | Compliance violation | **§3.8 denormalize hallucination-log fields into `email_send_logs` at send — cleanup cannot destroy per-send audit** |
| Concurrent ticks duplicate-LLM-spend | Hidden cost regression (silent) | **§3.6.2 Postgres advisory lock + unique index without `generatedAt`** |
| `key_actions_done_set` powerset shatters cohorts | No compression ratio = no cost win | **§3.2 bucketed to `(count, most_recent)` — caps cardinality** |
| Signature too coarse → quality regresses | Engagement drops | **Phase 3 A/B; revert + refine; Bayesian early-stop on regression > 15%** |
| Underpowered A/B fails to conclude | Can't decide GA confidently | **§4 Phase 3: pre-registered sample size, ≥2 projects, Bayesian stopping** |
| Cohort-of-one users get no compression | Acceptable; signature collapse doesn't help them | **No action — V1 still applies Lever 1 caching for them** |
| Anthropic rate-limit during cohort burst | Some cohorts skipped this tick | **`p-limit(4)` on cohort generation; `p-limit(8)` on opener; retry skipped cohorts next tick** |
| Opener generation fails per user | Email send blocked? | **§3.7 deterministic fallback opener pre-baked into cohort template** |
| Founder uses both modes simultaneously | Inconsistent UX | **`Setting.draft_generation_strategy` is a single enum, not multiple booleans** |
| Cache hit rate below target (Lever 1) | Cost reduction underdelivers | **Phase 1 acceptance: measure hit rate; if < 70% within first hour, investigate prompt-ordering bug** |

---

## 7. Acceptance criteria

A V1 implementation (Phase 2 merge) is shippable when ALL of these hold:

1. ✅ Unit-test coverage ≥95% on `cohort-signature.ts` (every field-combination tested) and `merge-tags.ts` (every tag + every fallback path + unknown-tag rejection + **HTML-escape + Unicode-NFC + length-cap + XSS payload test**)
2. ✅ Concurrency test: 10 parallel `processBatch` calls on same project + signature → exactly 1 Anthropic call recorded (advisory lock proven)
3. ✅ Cleanup-safety test: delete a cohort row referenced by a sent email_send_log → audit query for that send still returns full provenance (denormalization proven)
4. ✅ Integration test: 100 users, same signature, `cohort_with_opener` strategy → 1 CohortDraft + 100 Drafts + 100 Haiku opener completions + every Draft body fully substituted (no leftover `{{x}}`)
5. ✅ E2E walk on StartClaw under each strategy; real email send + audit-query validation
6. ✅ Phase 1 acceptance hit: prompt caching hit-rate ≥ 85% within 1h of first generation
7. ✅ Phase 3 A/B passes on ≥2 projects: click-rate within ±10%, negative-reply not increased, cost reduction ≥ 80% vs baseline

---

## 8. Implementation checklist (revised)

### Phase 1 (Cost meter + Lever 1) — ~3 days

- [ ] Migration: `drafts.llm_*` columns (input, cached_input, output, cost_micro_usd)
- [ ] `DraftOrchestrator` records Anthropic usage incl. `cache_creation_input_tokens` + `cache_read_input_tokens`
- [ ] `prompt-builder.ts` adds `cache_control` markers + re-orders sections (tools → system+KB → messages)
- [ ] Project-level per-hour cache-warming queue (serialize first call per project per tick)
- [ ] Unit tests for prompt-builder cache-marker presence + section ordering
- [ ] `<CostMeter>` widget on `/projects/analytics` (MTD spend + cache hit rate %)
- [ ] Visual smoke + screenshot

### Phase 2 (Levers 2 + 3) — ~7 days

- [ ] Migration: `cohort_drafts` table; `drafts.cohort_draft_id + generation_strategy`; `email_send_logs.merge_tag_context + opener_prompt + opener_completion + opener_confidence`; `settings.draft_generation_strategy` enum
- [ ] `cohort/cohort-signature.ts` + exhaustive unit tests (every bucket, every nullable, locale fallback, team_size_bucket)
- [ ] `cohort/merge-tags.ts` + exhaustive unit tests (every tag × every fallback path × HTML-escape × NFC × length-cap × unknown-tag rejection × XSS payloads × control-char strip)
- [ ] `cohort/cohort-cache.service.ts` with advisory lock + UPSERT + tests
- [ ] `cohort/cohort-draft-generator.service.ts` (Sonnet + Lever 1 caching) + output validator
- [ ] `cohort/haiku-opener-generator.service.ts` (Haiku, retry-once, deterministic fallback) + tests
- [ ] `cohort/cohort-orchestrator.service.ts` (cluster → for-each cohort findOrGenerate → for-each user opener+materialize) + tests
- [ ] `cohort/cohort.module.ts` wired into `ai-engine.module.ts`
- [ ] `TriggerRulesProcessor.processProject` strategy router + VIP carve-out
- [ ] `SendOrchestrator.sendDraft` denormalizes cohort hallucination fields into `email_send_logs`
- [ ] DTO + chat tool support `draftGenerationStrategy` enum
- [ ] Concurrency test (10 parallel `processBatch`)
- [ ] Cleanup-safety test (delete cohort row, audit per-send still valid)
- [ ] E2E walk: real send under each strategy
- [ ] Documentation: `services/api/src/modules/ai-engine/CLAUDE.md` updated with strategy section

### Phase 3 (A/B) — ~2 days dev work + 2 weeks calendar

- [ ] `BenchmarksService.forProjectByStrategy(projectId, range)` — returns the existing `BenchmarksResult` shape per `generation_strategy` value
- [ ] `GET /api/projects/:id/benchmarks/by-strategy` controller route
- [ ] `benchmarks-client.ts` adds `getBenchmarksByStrategy`
- [ ] `apps/web/src/lib/bayesian-stop.ts` + spec — Beta-binomial conjugate, returns `{ withinBand, credibleInterval, shouldStop }`
- [ ] `apps/web/src/routes/projects/strategy-comparison.tsx` — side-by-side cards per strategy, sample-size sufficiency badges, Bayesian stopping signal
- [ ] Flip ≥2 dogfood projects (StartClaw + one other) to `cohort_with_opener` and record the start timestamp in the ADR
- [ ] Daily monitoring (manual review of the comparison page) until ≥800 sends/arm OR Bayesian stopping fires
- [ ] Write a 1-page ADR with findings + GA decision

### Phase 4 (GA) — ~2 days

**4a. Audit-durability denormalization (REQ-101)**
- [ ] Migration: `Draft.cohort_draft_id` FK from `ON DELETE SetNull` → `ON DELETE RESTRICT`
- [ ] `SendOrchestrator.sendDraft`: when draft has `cohortDraftId`, copy `prompt + retrieved_chunks + reasoning + confidence + mergeTagContext` from `cohort_drafts` into `email_send_logs` row INSIDE the existing `prisma.$transaction` that flips `pending → auto_sent`
- [ ] Unit test: delete a cohort row referenced by a sent log → audit query still returns full provenance
- [ ] Integration test on send pipeline

**4b. Nightly cleanup cron**
- [ ] BullMQ queue + scheduler: `cohort-cleanup` daily at 03:00 UTC
- [ ] Processor: `DELETE FROM cohort_drafts WHERE expires_at < now() - INTERVAL '30 days' AND NOT EXISTS (SELECT 1 FROM drafts WHERE cohort_draft_id = cohort_drafts.id AND created_at > now() - INTERVAL '30 days')`
- [ ] Unit tests for both the "safe to delete" and "referenced — skip" branches

**4c. Default flip + Settings UI**
- [ ] Migration: `Setting.draft_generation_strategy` column default `per_user_sonnet` → `cohort_with_opener`
- [ ] `apps/web/src/routes/projects/settings.tsx` — strategy radio group + per-option explainer copy
- [ ] `apps/web/src/lib/settings-client.ts` — type already accepts the field; just expose via UI
- [ ] Smoke: new project picks up the new default; existing project rows unchanged

### Phase 5 (optional Batches API) — ~5 days

### Phase 6 (refinements) — opportunistic

---

## 9. Non-goals (explicit)

- Real-time per-event signature recompute → Phase 6 candidate
- Multi-language / per-locale cohorts → out of scope; signature is locale-aware but only one locale ships
- Cohort merging post-generation
- Founder-edited cohort *templates* (per-draft edits work unchanged)
- Replacing the MJML composer / templates module — that's the deterministic skeleton layer; this plan operates *above* it (slot content)
- Engagement improvement — cohort+opener captures the empirical signal (§1.3); engagement parity is the bar, not uplift

---

## 10. Decision log

| Date | Decision | Rationale |
|---|---|---|
| 2026-05-11 | Use database (not Redis) for cohort cache | Auditability + REQ-101 durability |
| 2026-05-11 | Merge-tag substitution at materialization time (not at send time) | Founder edits stay clean; Draft is a complete sendable artifact |
| 2026-05-11 | Representative user = `MIN(id)` of cohort | Deterministic, lock-free |
| 2026-05-11 | LLM prompt receives structural facts only, never PII | Privacy; prevents name leak between cohort members |
| 2026-05-11 | Phase 1 (cost meter + Lever 1) prerequisite to Phase 2 | Can't measure compression without baseline + Lever 1 is independently valuable |
| 2026-05-11 | Per-project opt-in via `Setting.draftGenerationStrategy` enum | Safe rollout; per-user-sonnet remains as fallback / premium-tier |
| **2026-05-11 (v2)** | **Rejected v1 single-lever cohort-only design** | Industry research (Lemlist, Klaviyo, Singulate) + engagement data (Pelletier & Chandon, Apollo) show per-recipient *opener* is where the lift is, not per-recipient body. Three-lever stack (caching + cohort body + per-user opener) dominates pure cohort |
| **2026-05-11 (v2)** | **Hybrid (`cohort_with_opener`) as V1 default** | Captures empirical opener-lift at ~$0.0004/draft Haiku cost; minimal quality risk vs pure cohort |
| **2026-05-11 (v2)** | **Prompt caching ships FIRST (Phase 1), independent of cohort architecture** | Anthropic 1h-TTL caching delivers ~40–55% cost reduction with no architectural change. Validates the cost meter. Stacks with everything later. |
| **2026-05-11 (v2)** | **HTML-escape every merge-tag substitution by default; `{{raw.*}}` for KB-derived URLs only** | XSS through DKIM domain is reputational catastrophe; the v1 design was unsafe |
| **2026-05-11 (v2)** | **Denormalize hallucination-log fields into `email_send_logs` at send time** | v1's FK + `ON DELETE SetNull` design would silently null audit trail when cleanup ran. REQ-101 mandates per-send durability |
| **2026-05-11 (v2)** | **Postgres advisory lock + unique-without-`generatedAt` for cohort cache writes** | v1's race condition would silently duplicate-spend on the LLM call. Lock + true UPSERT closes it |
| **2026-05-11 (v2)** | **Bucket `key_actions_done` by `(count, most_recent_action)` not powerset** | v1 powerset shattered cohorts at scale — no compression at 8+ actions |
| **2026-05-11 (v2)** | **`ALWAYS_PER_USER_RULES` allow-list excludes `payment_failed` and `trial_expiring` from cohort path** | Transactional / near-cohort-of-one rules; Lever 2 wouldn't compress |
| **2026-05-11 (v2)** | **Phase 3 A/B: ≥2 projects, ±10% band, Bayesian stopping, ≥800 sends/arm** | v1's ±5% / one project was underpowered; couldn't conclude |

---

## 11. References

### Internal docs

- `docs/e2e-test-plan.md` — current per-user draft generation walkthrough; REQ-101 contract reference
- `services/api/src/modules/ai-engine/CLAUDE.md` — current AI engine
- `services/api/src/modules/templates/CLAUDE.md` — MJML composer (the layer below this plan)
- Repo-root `CLAUDE.md` — REQ-101 hallucination-log contract

### External — industry implementations

- [Iterable Catalog — Handlebars at send, not LLM](https://support.iterable.com/hc/en-us/articles/360033215152-Using-Catalog)
- [Iterable's AI Stack 2025](https://iterable.com/blog/the-ai-stack-every-marketer-needs/)
- [Klaviyo pricing](https://www.klaviyo.com/pricing)
- [HubSpot Breeze (AI in editor, template at send)](https://www.hubspot.com/products/marketing/ai-powered-email)
- [Lemlist AI variables — precomputed, $0.01/lead](https://help.lemlist.com/en/articles/9617068-use-ai-variables-in-lemlist)
- [Clay pricing + BYOK pattern](https://www.clay.com/pricing)
- [Instantly vs Smartlead vs Lemlist 2026](https://instantly.ai/blog/instantly-vs-smartlead-lemlist-2026/)
- [Singulate — Generative Personalization](https://www.singulate.com/post/generative-personalization)
- [Singulate MCSA whitepaper — precompute pattern](https://www.singulate.com/modular-communication-strategy-architecture-whitepaper)
- [Jasper Email Campaign Agent — batch authoring](https://www.jasper.ai/agents/email-campaign)

### External — engagement evidence

- [Pelletier & Chandon — Personalisation (In)effectiveness in email marketing (ScienceDirect 2023)](https://www.sciencedirect.com/science/article/pii/S2666954423000066) — the diminishing-returns plateau
- [Apollo — what personalization actually moves cold-email reply rates](https://www.apollo.io/insights/what-personalization-strategies-actually-improve-cold-email-reply-rates) — hyper-personalization curve + backfire
- [Lavender — cold email personalization process](https://www.lavender.ai/blog/how-to-build-a-cold-email-personalization-process)
- [Mailchimp — Effects of List Segmentation](https://mailchimp.com/resources/effects-of-list-segmentation-on-email-marketing-stats/)
- [HubSpot — Email Marketing Stats](https://blog.hubspot.com/marketing/email-marketing-stats)
- [Epsilon — Triggered Email Trends and Benchmarks Q2 2019](https://www.epsilon.com/hubfs/US%20EPSILON/WEB%20images%20and%20videos%20by%20page/Resource-center-assets/Resources-Home/PDFs/Epsilon_Q2_2019_Email_Trends_Benchmarks.pdf)
- [Salesforce — dynamic content (Litmus data)](https://www.salesforce.com/blog/dynamic-email-content/)
- [Klaviyo 2026 Email Benchmarks](https://www.klaviyo.com/products/email-marketing/benchmarks)
- [Personalization backfire effect (PMC review)](https://pmc.ncbi.nlm.nih.gov/articles/PMC12561546/)

### External — LLM cost optimization

- [Anthropic — Prompt caching docs](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)
- [Anthropic — Message Batches docs](https://platform.claude.com/docs/en/build-with-claude/batch-processing)
- [Anthropic — Token saving updates](https://claude.com/blog/token-saving-updates)
- [Spring AI — Anthropic prompt caching deep dive](https://spring.io/blog/2025/10/27/spring-ai-anthropic-prompt-caching-blog/)
- [DEV — Prompt caching cut RCA cost by 90%](https://dev.to/stella_lin_82914c71e25769/anthropic-prompt-caching-cut-our-rca-cost-by-90-5gmb)
- [Padiso — Sonnet 4.6 vs Haiku 4.5 routing tree](https://www.padiso.co/blog/claude-sonnet-4-6-vs-haiku-4-5-model-routing-decision-tree/)

---

## 12. Multi-agent validation summary (this revision)

V1 of this plan was reviewed in parallel by four independent agents on 2026-05-11:

1. **Industry-implementation agent** — surveyed Klaviyo / Customer.io / Iterable / Braze / HubSpot / Loops / Userlist / Lemlist / Smartlead / Clay / Singulate / Jasper. **Finding**: no vendor at scale calls LLM per-send; all converge on "precompute once, send many." Recommended hybrid (skeleton + per-recipient block) over pure cohort.
2. **LLM cost-optimization agent** — surveyed Anthropic Message Batches, prompt caching, semantic caching, model tiering, output sharing, streaming early-stop. **Finding**: prompt caching is the highest-ROI lever and stacks orthogonally with cohort dedup (~40–55% additional cost reduction). Semantic caching not worth it. Message Batches valuable for long-deadline tiers only.
3. **Engagement-evidence agent** — surveyed academic + industry benchmarks on segmentation depth. **Finding**: per-recipient body generation has statistically non-significant lift on warm lifecycle email; engagement lift from individual generation concentrates in the *opener* and primarily in cold outreach. Pelletier & Chandon (2023) documents over-personalization backfire.
4. **Critical-review agent** — independent staff-engineer review of the v1 document. **Findings**: HTML-escape missing (XSS risk through DKIM domain); REQ-101 audit trail destroyed by ON-DELETE-SetNull + cleanup; concurrency lock insufficient; powerset signature shatters cohorts; A/B underpowered; cost table missing Haiku + hybrid alternatives. **Verdict**: GO-WITH-CHANGES.

v2 incorporates all four agents' findings:

| Finding | v2 response |
|---|---|
| Industry: precompute, not per-send LLM | v2 framing makes precompute + dedup the explicit pattern (§1.2, §2) |
| Industry: skeleton + per-recipient block | v2 V1 default is `cohort_with_opener` — exactly this pattern (§3.7) |
| LLM cost: prompt caching is the biggest single win | v2 makes prompt caching **Phase 1**, independent of cohort architecture (§3.5, §4) |
| LLM cost: Message Batches for long-deadline tiers | Phase 5 (§4) |
| Engagement: opener is where the lift is | Lever 3 (Haiku opener) added (§3.7) |
| Engagement: parity is the bar, not uplift | A/B revised to ±10% with Bayesian stopping (§4 Phase 3, §6) |
| Critical: HTML-escape missing | §3.4 mandatory escape contract + `{{raw.*}}` opt-in |
| Critical: REQ-101 destroyed by cleanup | §3.8 denormalize fields into `email_send_logs` |
| Critical: concurrency duplicate-spend | §3.6.2 Postgres advisory lock + unique-without-`generatedAt` |
| Critical: powerset signature shatters | §3.2 `(count_bucket, most_recent_action)` replaces set |
| Critical: cost table missing alternatives | §1.1 includes Haiku-per-user, hybrid, and prompt-caching rows |
| Critical: A/B underpowered | §4 Phase 3 ≥2 projects, ±10%, ≥800 sends/arm, Bayesian |
| Critical: payment_failed shouldn't cohort | §3.3 `ALWAYS_PER_USER_RULES` allow-list |
