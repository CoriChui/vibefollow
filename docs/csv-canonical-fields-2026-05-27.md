# CSV import — expanded canonical fields

**Date:** 2026-05-27
**Status:** proposal
**Trigger:** VibeSEO production analysis surfaced the "cold-start" problem — 269 imported/signed-up users stuck in `lifecycle_stage='onboarding'` because no engagement events ever followed and our CSV import was too thin to bootstrap state at upload time.

## Problem

Current canonical CSV fields (`packages/shared/src/types/csv-import.ts`):

```ts
['email', 'external_user_id', 'signup_at', 'timezone', 'first_name', 'last_name']
```

CSV import is the "we're switching to you" moment — founders have years of data in Mailchimp / Customer.io / Intercom / their own DB. Today we force them to drop everything beyond those 6 fields into a JSON `traits` blob, which:

- Stays invisible to trigger predicates (predicates can't read JSON without an explicit projection).
- Wastes denormalized columns the schema already has (`plan_name`, `plan_mrr`, `last_event_at`, `negatively_replied_at`).
- Breaks compliance assumptions — an unsubscribed-elsewhere customer gets emailed again the day after their list lands in our DB.
- Forces every user to start at `lifecycle_stage='signed_up'`, defeating the founder's existing knowledge.

## Recommendation

Promote ten columns to canonical. Each is backed by a column the schema already has on `TrackedUser` — zero or one new migrations.

### Critical — fix cold-start

| Column | Maps to | Why |
|---|---|---|
| `lifecycle_stage` | `TrackedUser.lifecycleStage` | Without this, every imported user starts at `signed_up` and we wait for events to promote them. Founders already know who's activated/paying/churned. |
| `last_event_at` | `TrackedUser.lastEventAt` | Real engagement signal. Powers "dormant > 30d" trigger predicates from day one. |
| `unsubscribed_at` | new column on `TrackedUser` *(or derive into `Suppression` at import)* | Compliance-critical. If a customer unsubscribed in Mailchimp, we MUST honor that. Today we'd email them. |

### High value — revenue context

| Column | Maps to | Why |
|---|---|---|
| `plan_name` | `TrackedUser.planName` | Already denormalized for "all yearly subscribers" queries; only `subscription_changed` events populate it today. |
| `plan_interval` | `TrackedUser.planInterval` | `'monthly' \| 'yearly' \| 'lifetime'`. |
| `plan_mrr` | `TrackedUser.planMrr` (cents) | Enables MRR-aware audiences ("re-engage churning ≥$50/mo accounts"). |
| `plan_changed_at` | `TrackedUser.planChangedAt` | Anchors plan timeline so churn-window predicates work. |

### Compliance / per-row control

| Column | Maps to | Why |
|---|---|---|
| `negatively_replied_at` | `TrackedUser.negativelyRepliedAt` | Existing column; currently set only by the Postmark inbound webhook. |
| `manually_disabled` | `TrackedUser.manuallyDisabled` | Per-user suppress; bypasses every trigger. |
| `fire_welcome_emails` (boolean) | per-row override of the existing job-level flag | Lets the founder mark "these 50 are activated, don't welcome them; welcome the rest" in one upload. |

### Lower priority — keep in `traits` for now

`tags` (comma-separated), `company`, `country`, `locale`, `role`/`title`, `external_id_source`. Graduate later if usage warrants.

## Final canonical set

```ts
export const CSV_CANONICAL_FIELDS = [
  // existing
  'email',
  'external_user_id',
  'signup_at',
  'timezone',
  'first_name',
  'last_name',
  // new — fix cold-start + revenue context
  'lifecycle_stage',
  'last_event_at',
  'unsubscribed_at',
  'plan_name',
  'plan_interval',
  'plan_mrr',
  'plan_changed_at',
  // new — compliance / per-row control
  'negatively_replied_at',
  'manually_disabled',
  'fire_welcome_emails',
] as const;
```

## Implementation surface

1. Extend `CSV_CANONICAL_FIELDS` + `CsvColumnMapping` in `packages/shared/src/types/csv-import.ts`.
2. Update the AI mapper prompt in `services/api/src/modules/imports/csv-column-mapper.service.ts` so Claude Haiku knows about the new target fields.
3. Extend `csv-row-transform.ts` to coerce + validate the new fields (booleans, ISO timestamps, lifecycle stage enum, integer plan_mrr).
4. Update the import processor to write the new fields onto `TrackedUser` during upsert.
5. Update the wizard's mapping screen UI to expose the new dropdown targets.
6. Possibly: new migration if `unsubscribed_at` becomes a first-class column instead of being routed into the `Suppression` table.

## Risks

- **Schema validation strictness**: a row with `plan_mrr="$49/mo"` should be rejected with a clear error, not silently coerced to NaN. The row transform already returns `null` on coercion failure; new fields need the same treatment.
- **Lifecycle stage enum drift**: `LifecycleStage` lives in `packages/shared/src/types/lifecycle.ts`. The CSV ingest must validate against that exact set; an unknown value fails the row, not the whole job.
- **Backward compatibility**: existing imports keep working — every new field is optional in the mapping. Old jobs replay against the new code without errors.

## Out of scope (for now)

- Importing past *events* via CSV. The current scope is users only (`TrackedUser`); events come through the live API.
- Importing past *drafts*. Same reason.
- A "merge with existing user" toggle. Today upsert is keyed on `(project_id, external_user_id)`; CSV imports already follow that.
