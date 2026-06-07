# Stripe Connector — "Connect Stripe" import

**Date:** 2026-06-08
**Status:** Approved direction (restricted-key paste · one-time backfill · all-customers-with-cap)
**Goal:** A SaaS founder pastes a read-only Stripe restricted key; Vibefollow backfills their existing customers AND their lifecycle history (trials, conversions, cancellations, payment failures) into the tracked-users + events model — lighting up the trial/conversion/churn/winback triggers for their current book with zero SDK work and zero column mapping.

## Why this exists

CSV import has two upstream problems: founders don't know what to export, and it only ever emits `user_signed_up` (so a 5,000-customer import yields only welcome emails). For the ICP — SaaS on Stripe — Stripe already holds every lifecycle event the 8 triggers consume, with a fixed schema. "Connect Stripe" is the no-mapping, no-guesswork import. The decided MVP is a **one-time backfill** (restricted key, no OAuth, no ongoing webhook sync, no usage/feature events — all phase 2).

## Reuse map (from the codebase audit)

Almost the entire import target is reusable; the only genuinely new code is the connection (encrypted key + validation) and the Stripe→canonical-event mapping.

| Piece | Reuse / build |
|---|---|
| `CryptoService` AES-256-GCM (encrypted column, masked, never logged) | **Reuse** — stores the restricted key, same pattern as webhook signing secrets |
| `IngestService.applyUserUpsert(projectId, dto, {welcomeSuppressed})` | **Reuse verbatim** |
| `IngestService.applyEventCreate(projectId, ip, dto, occurredAtIso, {fromImport})` | **Reuse verbatim** |
| Event dedupe (`events_dedupe_unique` partial index) | **Reuse** — re-running the backfill is idempotent |
| `ImportJob` status/progress/cancel machinery + `GET imports/:jobId` poll | **Reuse**, with additive columns (below) |
| BullMQ queue + processor pattern, status-check-between-chunks cancellation | **Reuse** as a parallel processor |
| CSV column-mapping UI, AI mapper, error-CSV | **Skip** — Stripe schema is fixed; failures are job-level not row-level |
| Stripe SDK client instantiation (exists in `billing.service.ts` for PLATFORM billing) | **Reuse the pattern only** — founder's Stripe ≠ Vibefollow's Stripe |

## 1. Connection — `StripeConnection`

New Prisma model + migration:

```prisma
model StripeConnection {
  id              String   @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  projectId       String   @unique @map("project_id") @db.Uuid
  accessToken     Bytes    @map("access_token")            // AES-256-GCM (CryptoService)
  stripeAccountId String   @map("stripe_account_id")       // acct_… (plaintext; public id)
  status          String   @default("active")              // 'active' | 'revoked'
  lastBackfillAt  DateTime? @map("last_backfill_at") @db.Timestamptz
  createdAt       DateTime @default(now()) @map("created_at") @db.Timestamptz
  updatedAt       DateTime @updatedAt @map("updated_at") @db.Timestamptz
  project Project @relation(fields: [projectId], references: [id], onDelete: Cascade)
  @@map("stripe_connections")
}
```

`StripeConnectionService`:
- `connect(projectId, restrictedKey)` — instantiate `new Stripe(restrictedKey)`, call `stripe.accounts.retrieve()` to (a) prove the key is valid and (b) capture `acct_…`. Reject on auth failure with a founder-readable message. Encrypt the key via `CryptoService.encrypt`, upsert the row `{ status: 'active' }`. Returns `{ stripeAccountId, status }` — NEVER the key.
- `getClient(projectId)` — decrypt → `new Stripe(key)`; throws `stripe_not_connected` if no active row.
- `getStatus(projectId)` — `{ connected, stripeAccountId?, lastBackfillAt?, status? }`, no secret.
- `disconnect(projectId)` — delete the row.
- On any 401 from the founder's key mid-backfill, set `status = 'revoked'` (founder must reconnect).

Endpoints (project-scoped, founder-owned, same guard as other project routes):
- `POST /projects/:id/stripe-connection { restrictedKey }` → `{ data: { stripeAccountId, status } }` (validates live).
- `GET /projects/:id/stripe-connection` → `{ data: { connected, stripeAccountId?, lastBackfillAt?, status? } }`.
- `DELETE /projects/:id/stripe-connection` → 204.

**Key-shape guard:** accept only keys beginning `rk_` (restricted) or `sk_test_` (test mode). Reject a live secret `sk_live_` with copy explaining to create a *restricted* key (we never want a write-capable live key).

## 2. Backfill job — extend the import engine

`ImportJob` additive columns (no nullability change to existing CSV columns; Stripe rows use sentinels):
- `kind ImportJobKind @default(csv)` — new enum `csv | stripe`.
- `backfillMonths Int?` — null = all-time; N = only customers created within the last N months.
- Stripe jobs set `filename = 'Stripe backfill'`, `sizeBytes = 0`, mapping columns null (those columns stay NOT NULL; sentinels avoid a migration on the existing table).

`QueueName.StripeImport = 'stripe-import'` (registered globally via `ALL_QUEUES`).

`StripeImportProcessor` (`@Processor(QueueName.StripeImport, { concurrency: 1 })` — don't hammer Stripe):
1. Load the `ImportJob` (kind `stripe`) + `StripeConnection`; set status `importing`.
2. `getClient(projectId)`; paginate `stripe.customers.list({ limit: 100 })` via `autoPagingEach`, honoring `backfillMonths` as a `created.gte` filter.
3. Per customer: upsert the user, then derive events from the customer's subscriptions (`stripe.subscriptions.list({ customer })`) and invoices (`stripe.invoices.list({ customer, status: 'open'|... })`) — emit via §3.
4. Update `rowsTotal/rowsCreated/rowsUpdated/rowsErrored` periodically; check `status === 'cancelled'` between customer batches and exit cleanly if so.
5. On completion set `completed` + `StripeConnection.lastBackfillAt = now`. 401 → set connection `revoked` + job `failed` (message "Stripe key was revoked or invalid — reconnect"). 429 → BullMQ retry with backoff; after 3 attempts, job `failed`.

Endpoint `POST /projects/:id/stripe-import/backfill { backfillMonths? }` → guard, require an active connection, create the `ImportJob` (kind stripe), enqueue, return `{ data: { jobId, status } }`. Idempotency: refuse to enqueue a second backfill while one is `queued|importing` for the project (same guard style as the onboarding-import). The existing `GET /projects/:id/imports/:jobId` (status/progress) and cancel endpoint serve the Stripe job unchanged.

## 3. Stripe → canonical events

Per customer, emit through the unchanged ingest methods. User upsert: `external_user_id = stripe customer id`, `email`, `timezone` (from Stripe if present), traits `{ stripe_customer_id, plan?, mrr? }`. Every `applyUserUpsert` passes `welcomeSuppressed: true`. Every `applyEventCreate` passes `fromImport: true`.

| Stripe source | Canonical event | occurredAt | properties |
|---|---|---|---|
| `customer.created` | `user_signed_up` | `customer.created` (or window-start if older than `backfillMonths`) | `{ source: 'stripe' }` |
| subscription with `status='trialing'` or a past trial | `trial_started` | `subscription.start_date`/`trial_start` | `{ trial_end_date: sub.trial_end }` (feeds `trial_expiring`) |
| subscription `status='active'` (or trial→active) | `subscription_changed` | `current_period_start`/status-transition | `{ plan: price.nickname/product, interval, mrr: amount }` |
| subscription `canceled_at` set | `subscription_cancelled` | `canceled_at` | `{ plan, reason: cancellation_details? }` |
| `invoice` with `status` indicating failure / `attempt_count>0` unpaid | `payment_failed` | invoice `created`/last attempt | `{ invoice_id, amount, reason }` |

Events derived per customer are collected and written in `occurredAt` order. Not derivable from Stripe (documented in UI, need the SDK): `feature_used`, `usage_threshold_reached`, `onboarding_step`, `user_invited`.

A helper module `stripe-event-mapper.ts` (pure functions: `customerToUser`, `subscriptionToEvents`, `invoiceToEvents`) holds this mapping so it's unit-testable without hitting Stripe.

## 4. Suppression semantics

- `welcomeSuppressed: true` on every imported user — hard rule, no toggle. A backfill is by definition existing customers; welcoming them is the cardinal sin.
- `fromImport: true` on every event — synthetic history doesn't dissolve trigger watermarks.
- But trigger *eligibility* stays open: a churned customer with `subscription_cancelled` in history is immediately a `churned_reactivation` / `at_risk_winback` candidate; a customer whose `trial_end_date` is near is a `trial_expiring` candidate. That's the value — re-engage the existing book on import.
- A later real event (SDK now, or phase-2 Stripe webhook) is `fromImport: false` and wakes the rest of the funnel.
- Re-running the backfill is idempotent (user upsert by external id; event dedupe index).

## 5. Frontend — Stripe tab on the import surface

`/projects/import` gains two tabs: **CSV** (existing flow untouched) and **Stripe** (new).

Stripe tab states:
- **Not connected:** restricted-key input (`<Input>` primitive, password-masked), click-by-click instructions ("Stripe Dashboard → Developers → API keys → Create restricted key → grant *read* on Customers, Subscriptions, Invoices → paste here"), and a deep link to Stripe's restricted-key creation page. Submit → `POST stripe-connection`; on success advance to connected.
- **Connected:** show `stripeAccountId` + last-backfill time; an optional "Only import the last N months" selector (maps to `backfillMonths`, default all-time); a primary "Import my customers" button → `POST stripe-import/backfill` → reuse the existing CSV import progress + done screens (same `GET imports/:jobId` poll). A "Disconnect" affordance. A muted note: "Stripe gives us signups, trials, conversions, cancellations and payment failures. Product-usage events (feature used, limits) still need the SDK."

New web client `stripe-connection-client.ts` (connect/getStatus/disconnect) + `stripe-import-client.ts` (startBackfill) + poll hooks mirroring the existing import/import-status hooks. The Go-live Connect step's "Import users instead →" already points at `/projects/import`, which now hosts both tabs — no change needed there.

## Out of scope (phase 2)

- Stripe Connect OAuth (one-click connect).
- Ongoing webhook sync (live Stripe events without SDK) — needs a separate `StripeWebhookEndpoint` + signature verification + dispatch.
- Usage/feature events (`feature_used`, `usage_threshold_reached`) — not in Stripe.
- Per-event founder review/mapping UI (the mapping is fixed and trusted).

## Failure paths

- Invalid/over-scoped/`sk_live_` key at connect → 400 with corrective copy; nothing stored.
- Key revoked mid-backfill (401) → connection `revoked`, job `failed`, founder prompted to reconnect; already-imported rows persist (idempotent on retry).
- Stripe 429 → backoff + retry (3×), then `failed`.
- Backfill already running → second request rejected (idempotency guard), founder sees the in-flight job.
- Customer with no email → still imported (external id is the stripe customer id); events still attach.
- Re-run backfill → idempotent, counts reflect updated vs created.

## Testing

- `StripeConnectionService`: connect validates via a mocked Stripe `accounts.retrieve` (success captures acct id + encrypts; auth failure rejects, stores nothing); key-shape guard (rk_/sk_test_ accepted, sk_live_ rejected); getClient decrypts; disconnect deletes; 401 path marks revoked.
- `stripe-event-mapper.ts` pure unit tests: each Stripe fixture (trialing sub, active sub, canceled sub, failed invoice, old customer beyond window) → expected canonical events + props + occurredAt ordering; welcomeSuppressed/fromImport asserted at the call sites.
- `StripeImportProcessor` (mocked Stripe paginator + spied ingest): full backfill writes users+events through ingest with the right flags; cancellation between batches; 401 → revoked+failed; idempotent re-run.
- Endpoints: connect/get/disconnect contract; backfill enqueues + idempotency guard; ownership guard.
- Frontend: Stripe tab states (not-connected form, connect success → connected, backfill → progress reuse); key-masking; client/hooks.
- Reuse-safety: CSV import path and existing import-job tests stay green (the `kind` default `csv` + sentinel columns must not regress CSV).
- Full api + web suites, typecheck, build. Manual: run a backfill against a real Stripe **test-mode** account and confirm users + the five event types land with suppression correct.
