# Control-plane schema (release 2026-05-03-agentic-control-plane, feature 01)

## Status

Accepted — 2026-05-03

## Context

Five deep-review reports independently surfaced the same set of missing primitives: BrandProfile,
Template+TemplateVersion, TriggerRuleConfig, ChatSession+ChatMessage+ChatBudget+AgentAction, and
Audience+Sequence+SequenceStep+SequenceEnrollment. Without them, every downstream feature ships its
own fragmentary migration, creating schema drift, FK chain breakages, and avoidable rework.

Reports consulted:

- `~/.claude/reports/2026-05-03-ux-bottleneck-audit.md`
- `~/.claude/reports/2026-05-03-template-generation-strategy.md`
- `~/.claude/reports/2026-05-03-chatbot-architecture-plan.md`
- `~/.claude/reports/2026-05-03-mcp-server-design.md`
- `~/.claude/reports/2026-05-03-data-model-capability-gaps.md`

## Decision

Ship all five model groups (BrandProfile; Template + TemplateVersion; TriggerRuleConfig;
ChatSession + ChatMessage + ChatBudget + AgentAction; Audience + Sequence + SequenceStep +
SequenceEnrollment), plus four nullable Draft column additions (templateId, templateSlots,
sequenceEnrollmentId, sequenceStepId) and the `DraftStatus.pending_reply` enum value, in ONE
Prisma migration with seeded backfill, atomically.

## Why one migration not five

Foreign keys cross between model groups: TriggerRuleConfig.templateId → Template;
Sequence.audienceId → Audience; SequenceStep.templateId → Template;
SequenceEnrollment.trackedUserId → TrackedUser. Splitting the migration across PRs forces
ordering constraints between them and risks dangling FKs mid-release. A single migration is
atomic within a Postgres transaction — either all groups land or none do.

## Why one shared agent_actions table (resolved Q2)

In-app chat and MCP both write near-identical audit rows. A single `agent_actions` table with
`surface ENUM('in_app_chat', 'mcp_stdio')` keeps the founder-facing "Claude activity" timeline
a single query and matches the cross-cutting architecture decision "one shared tool registry, two
executors." The research resolution (resolved_questions Q2 in
`workspace/releases/2026-05-03-agentic-control-plane/research-output.yaml`) is:

> Single agent_actions table with surface ENUM('in_app_chat','mcp_stdio'), apiKeyId nullable
> (set when surface='mcp_stdio'), ipAddress nullable. Index on (projectId, createdAt desc)
> drives the activity timeline UI.

Two separate tables (agent_actions + mcp_audit_log) would duplicate the audit code path and
require a UNION query in the activity UI.

## Why ChatBudget keys on founderId only

MCP and in-app chat both draw from one wallet so founders cannot double their effective spend by
alternating surfaces. The default `monthlyCapMicroUsd = 50_000` ($0.05 free-tier ceiling);
a paid upgrade sets the per-row cap at feature 03 wire-up time.

## Why Draft.templateSlots / sequenceEnrollmentId / sequenceStepId / templateId in this feature (resolved Q1)

These are nullable column additions on an existing table — zero behavior change. Adding them now
costs approximately 10 LOC of Prisma schema. Deferring forces a backfill migration on what could
be a large `drafts` table by the time features 07 and 11 land, and either re-derives per-draft
slot values on every render (losing personalised history) or ships its own migration.

The research resolution (resolved_questions Q1 in
`workspace/releases/2026-05-03-agentic-control-plane/research-output.yaml`) is:

> Add Draft.templateSlots Json? @db.JsonB in feature 01 alongside templateId,
> sequenceEnrollmentId, sequenceStepId. All four columns nullable for backward compat. Total
> cost: ~10 LOC of Prisma schema. Eliminates a future migration.

## Why DraftStatus.pending_reply in this feature (resolved Q5)

Feature 10 (reply copilot) needs a draft status that the autopilot gate permanently excludes from
auto-send (REQ-072). Adding `pending_reply` via `ALTER TYPE` in a later migration is technically
valid, but bundling it here means feature 10 has zero schema work — it implements business logic
only. This is a one-line addition in feature 01.

The research resolution (resolved_questions Q5 in
`workspace/releases/2026-05-03-agentic-control-plane/research-output.yaml`) is:

> Add `pending_reply` to the DraftStatus enum in feature 01's schema migration. Feature 10 then
> writes drafts with status='pending_reply'. The autopilot gate excludes this status from
> auto_sent transitions (already excludes anything not in [pending, approved, edited] per
> send-orchestrator.ts:42-46).

## Why empty predicateJson on seeded TriggerRuleConfig

Feature 09 wires the predicate compiler and decides per-kind defaults (e.g. `{stallHours: 48}`
for `onboarding_stall`). Pre-populating `predicateJson` here would create a false source-of-truth
before the compiler exists and the rule semantics are finalised.

## Consequences

- Downstream features (02–11) inherit a clean substrate with zero schema work required for the
  canonical entities defined here.
- The schema adds 12 new tables that have no service-layer consumers in this feature — they sit
  empty (except for 8 seeded `trigger_rule_config` rows + 1 `brand_profile` + 1 default template
  per existing project) until features 02–11 land. This is intentional and tracked here so
  reviewers do not flag "unused tables."
- Future schema additions to these new models (e.g. `TemplateEdit` per the data-model capability
  gaps report, Open Question 3) will require their own migrations — this feature does not claim
  to be the final shape of any of these models.
- Three partial unique indexes (`one_default_per_project`, `trigger_rule_kind_unique_per_project`,
  `agent_actions_idempotency_per_founder`) are enforced by raw SQL in the migration. Future
  `prisma db pull` runs will NOT round-trip them — a comment block at the top of `schema.prisma`
  flags this for maintainers.
