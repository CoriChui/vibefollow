# Stripe Connector Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A founder pastes a read-only Stripe restricted key and Vibefollow backfills their customers + lifecycle history (signups, trials, conversions, cancellations, payment failures) into tracked-users + events — no SDK, no column mapping.

**Architecture:** New `StripeConnection` (encrypted key via existing CryptoService) + a `StripeImportProcessor` that paginates the founder's Stripe and writes through the UNCHANGED `IngestService` using a pure `stripe-event-mapper`. Reuses the `ImportJob` status/progress/cancel machinery and the import frontend (new Stripe tab).

**Spec:** `docs/superpowers/specs/2026-06-08-stripe-connector-design.md` (every implementer reads it first)

**Conventions:** branch `feat/stripe-connector`. API unit tests `pnpm --filter @ai-revenue-manager/api exec jest <pattern>`; int tests `TESTURL=$(grep -m1 "^DATABASE_URL" services/api/.env | sed 's/DATABASE_URL=//; s/"//g; s|/ai_revenue_manager_db|/ai_revenue_manager_test_db|') && DOCKER_HOST=unix://$HOME/.docker/run/docker.sock DATABASE_URL="$TESTURL" pnpm --filter @ai-revenue-manager/api exec jest <pattern> --config jest-int.config.cjs`. Web `pnpm --filter @ai-revenue-manager/web exec vitest run <path>`. Conventional Commits, no AI attribution, hooks run. Dev DB: postgres container `ai-followups-postgres-1`, host 51364 (DOCKER_HOST=unix://$HOME/.docker/run/docker.sock if the socket is at the user path). KNOWN pre-existing api failures (draft-orchestrator/draft-queue/send-orchestrator) are not yours. The Stripe SDK is already a dependency (used in `billing.service.ts:17,66` — `import Stripe from 'stripe'; new Stripe(key)`).

---

### Task 1: Schema foundation — StripeConnection, ImportJob.kind, queue name

**Files:** `services/api/prisma/schema.prisma`, new migration `services/api/prisma/migrations/20260608_stripe_connector/migration.sql`, `services/api/src/queues/queue-names.ts`

- [ ] **Prisma:** add the `StripeConnection` model (verbatim from spec §1), add `onboardingStripe StripeConnection?` back-relation to `Project` (name the relation field sensibly — check Project's other back-relations for style), add `kind ImportJobKind @default(csv)` + `backfillMonths Int?` to `ImportJob`, and the enum `enum ImportJobKind { csv stripe }`.
- [ ] **Migration** (hand-authored, mirror `20260607_onboarding_import_status/migration.sql` conventions):
  - `CREATE TYPE "ImportJobKind" AS ENUM ('csv', 'stripe');`
  - `ALTER TABLE "import_jobs" ADD COLUMN "kind" "ImportJobKind" NOT NULL DEFAULT 'csv', ADD COLUMN "backfill_months" INTEGER;`
  - `CREATE TABLE "stripe_connections" (...)` with the columns from the model (uuid pk default gen_random_uuid(), project_id uuid unique, access_token bytea NOT NULL, stripe_account_id text NOT NULL, status text NOT NULL DEFAULT 'active', last_backfill_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL), unique index on project_id, FK to projects ON DELETE CASCADE.
  - Add a leading `///` doc comment on the model (schema convention — every business model has one).
- [ ] **Apply + record** (dev DB): apply the SQL via psql, `pnpm prisma migrate resolve --applied 20260608_stripe_connector`, `pnpm prisma generate`. If the int-test DB needs it too, apply there as well (the jest-int run will tell you).
- [ ] **Queue name:** add `StripeImport = 'stripe-import'` to the `QueueName` enum with a doc comment (registered globally via `ALL_QUEUES`).
- [ ] Verify: `cd services/api && pnpm prisma validate && pnpm turbo check-types --filter=@ai-revenue-manager/api`; psql `\d stripe_connections` shows the table. Commit `feat(api): stripe connection model + import-job kind + queue`.

---

### Task 2: StripeConnectionService + connection endpoints

**Files:** create `services/api/src/modules/stripe-connector/stripe-connection.service.ts` (+ spec), `stripe-connection.controller.ts` (+ int-spec), `stripe-connector.module.ts`, `dto/connect-stripe.dto.ts`; wire the module into `app.module.ts`.

TDD. The module imports `CryptoModule` (NOT global — see `webhooks.module.ts:25` for the import), `PrismaService`, and `ProjectsModule` (for the ownership guard / `getOwned`).

- [ ] **Service spec first** — mock Stripe (`accounts.retrieve`), CryptoService, Prisma. Cases:
  - `connect`: valid `rk_…` key → calls `accounts.retrieve`, encrypts via crypto, upserts `{ status:'active', stripeAccountId }`, returns `{ stripeAccountId, status }` (never the key).
  - key-shape guard: `sk_live_…` rejected (BadRequest, corrective code `stripe_live_key_rejected`), nothing stored; `rk_…` and `sk_test_…` accepted.
  - invalid key → `accounts.retrieve` throws → BadRequest `stripe_key_invalid`, nothing stored.
  - `getClient`: active row → decrypts + returns a Stripe instance (assert `crypto.decrypt` called with the stored bytes); no row → throws `stripe_not_connected`.
  - `getStatus`: row → `{ connected:true, stripeAccountId, lastBackfillAt, status }`; no row → `{ connected:false }`; never returns the token.
  - `disconnect`: deletes the row.
  - `markRevoked(projectId)`: sets status `revoked` (used by the processor on 401).
- [ ] **Service impl** — Stripe instantiation mirrors `billing.service.ts` (`new Stripe(key)`). Make Stripe construction injectable/mockable: a small `createStripeClient(key): Stripe` factory function exported from the service file (or a provider) so the spec can stub it without a real network call. `connect` validates shape (`rk_`/`sk_test_` prefix) BEFORE any network call.
- [ ] **DTO:** `ConnectStripeDto { restrictedKey: string (min length, trimmed) }` via the project's Zod validation pipe pattern (see other DTOs).
- [ ] **Controller** (`@Controller('projects/:projectId/stripe-connection')`, `@CurrentFounder` + `projects.getOwned` guard like the onboarding controllers):
  - `POST` → `connect` → `{ data: { stripeAccountId, status } }`.
  - `GET` → `getStatus` → `{ data: {...} }`.
  - `DELETE` → `disconnect` → 204.
- [ ] **int-spec** (jest-int, real test DB): POST with a mocked Stripe (provide the Stripe factory as a test override or mock the module) → row persisted, token column is bytes not plaintext; GET returns connected without token; DELETE removes it; 401 without JWT; 404 foreign founder; `sk_live_` → 400.
- [ ] Wire `StripeConnectorModule` into `app.module.ts`. Verify unit+int+typecheck. Commit `feat(api): stripe connection service + endpoints (encrypted restricted key)`.

---

### Task 3: stripe-event-mapper (pure mapping)

**Files:** create `services/api/src/modules/stripe-connector/stripe-event-mapper.ts` (+ spec).

Pure, network-free functions operating on Stripe object shapes (use the `stripe` package types: `Stripe.Customer`, `Stripe.Subscription`, `Stripe.Invoice`). This is the core new logic — heavy TDD.

- [ ] **Spec first** with hand-built Stripe fixtures. Functions + cases:
  - `customerToUser(customer, opts: { windowStartUnix?: number }) → TrackedUserUpsertDto`-shaped object: external_user_id = customer.id, email (may be null → omit), timezone if derivable (else omit), traits `{ stripe_customer_id }`. Plus `signupEvent`: a `user_signed_up` at `customer.created`, clamped to `windowStartUnix` if older.
  - `subscriptionToEvents(sub) → CanonicalEventInput[]`: trialing (or has `trial_start`) → `trial_started` with `{ trial_end_date }` at `trial_start`; active (or trial→active transition) → `subscription_changed` with `{ plan, interval, mrr }`; `canceled_at` set → `subscription_cancelled` at `canceled_at` with `{ plan }`. (A single sub can yield multiple events across its lifecycle — e.g. trial then active then cancel.)
  - `invoiceToEvents(invoice) → CanonicalEventInput[]`: failed/unpaid-with-attempts → `payment_failed` with `{ invoice_id, amount, reason }` at the last attempt time.
  - An assembly helper `customerToCanonicalEvents(customer, subs, invoices, opts)` that returns all events for a customer sorted ascending by occurredAt (so ingest writes them in order).
  - Event names MUST match the canonical set in `packages/shared` (import the constant/type, don't hardcode strings loosely — verify the exact names: `user_signed_up`, `trial_started`, `subscription_changed`, `subscription_cancelled`, `payment_failed`).
  - Define a local `CanonicalEventInput` type `{ name, occurredAtUnix, properties }` the processor will turn into `EventCreateDto` + occurredAtIso.
- [ ] Edge cases tested: customer older than window → signup clamped to window start; customer with no subscriptions → only signup; sub with trial_end in the future → trial_started emitted with trial_end_date; canceled sub → both the original active/trial event(s) AND the cancellation; failed invoice → payment_failed; missing/zero amounts → sensible defaults; ordering across mixed sources.
- [ ] Verify spec green. Commit `feat(api): stripe → canonical event mapper`.

---

### Task 4: StripeImportProcessor + backfill endpoint

**Files:** create `services/api/src/modules/stripe-connector/stripe-import.processor.ts` (+ spec), extend `stripe-connection.controller.ts` (or a sibling `stripe-import.controller.ts`) with the backfill route (+ int-spec), `stripe-import.constants.ts` (job-name constant, avoid circular imports — mirror `onboarding-starter.constants.ts`).

- [ ] **Backfill endpoint** (TDD): `POST /projects/:projectId/stripe-import/backfill { backfillMonths?: number|null }` — guard, require active `StripeConnection` (404/400 `stripe_not_connected` otherwise), idempotency guard (reject if an `ImportJob` kind=stripe with status `queued|importing` exists for the project — same pattern as onboarding-import's stale guard, return the existing job's status), create the `ImportJob` (kind `stripe`, `filename='Stripe backfill'`, `sizeBytes=0`, `backfillMonths`, status `queued`), enqueue `StripeImport` with `{ jobId, projectId }` + `{ attempts: 3, backoff: exponential 5000, removeOnComplete:100, removeOnFail:100 }`, return `{ data: { jobId, status } }`.
- [ ] **Processor** (`@Processor(QueueName.StripeImport, { concurrency: 1 })`, WorkerHost) spec first — mock `StripeConnectionService.getClient` to return a fake Stripe whose `customers.list().autoPagingEach` yields fixtures, spy `IngestService.applyUserUpsert`/`applyEventCreate`, mock the mapper or use the real one. Cases:
  - happy path: status → `importing`; per customer, `applyUserUpsert(projectId, dto, { welcomeSuppressed: true })` then each event via `applyEventCreate(projectId, null, eventDto, occurredAtIso, { fromImport: true })` in occurredAt order; rows counts updated; status → `completed`, `lastBackfillAt` set.
  - cancellation: status flips to `cancelled` between batches → processor stops, leaves `cancelled`.
  - 401 from Stripe → `connectionService.markRevoked` + job `failed` (message), no rethrow loop.
  - 429 → rethrow so BullMQ retries (assert it propagates; the attempts:3 config handles backoff).
  - idempotent re-run: applyUserUpsert/applyEventCreate are idempotent at the ingest layer (dedupe) — processor doesn't need its own dedup; assert it just re-calls.
- [ ] **Implementation:** use `backfillMonths` → `created.gte` filter on `customers.list`; per customer fetch subscriptions + invoices (mockable), run the mapper, write through ingest. `welcomeSuppressed:true` and `fromImport:true` are NON-NEGOTIABLE on every call (the suppression guarantee). Update `ImportJob` counts every batch; check `status==='cancelled'` between customer batches.
- [ ] int-spec for the backfill endpoint (enqueue + idempotency + not-connected). Run all stripe-connector api specs + int + typecheck. Commit `feat(api): stripe backfill processor + endpoint`.

---

### Task 5: Frontend — Stripe tab on the import surface

**Files:** create `apps/web/src/lib/stripe-connection-client.ts` (+ test), `apps/web/src/lib/hooks/stripe-connection.ts` + `stripe-import.ts` (+ tests), `apps/web/src/components/import/stripe-import-tab.tsx` (+ test); modify `apps/web/src/routes/projects/import.tsx` to host CSV + Stripe tabs.

Read `apps/web/src/routes/projects/import.tsx`, `apps/web/src/lib/imports-client.ts`, and the existing import progress/done screens first — reuse the progress + done UI for the Stripe backfill job (it's the same `getImport(projectId, jobId)` poll).

- [ ] **Clients (TDD):** `stripe-connection-client.ts` — `connectStripe(projectId, restrictedKey)`, `getStripeConnection(projectId) → { connected, stripeAccountId?, lastBackfillAt?, status? }`, `disconnectStripe(projectId)`; `startStripeBackfill(projectId, backfillMonths?)` (in stripe-import-client or alongside). Mirror imports-client's envelope handling + makeHeaders.
- [ ] **Hooks (TDD):** `useStripeConnection(projectId)` (React Query), `useStripeBackfill` mutation. Mirror existing import hooks.
- [ ] **`StripeImportTab` (TDD):** not-connected → password-masked `<Input>` for the key + the click-by-click instructions + deep link `https://dashboard.stripe.com/apikeys/create?name=Vibefollow&permissions[]=rak_customer_read&...` (use a plain link to the restricted-key page; exact permission querystring is best-effort — a link to `https://dashboard.stripe.com/apikeys` is acceptable if the deep param form is uncertain) + submit → connect → on success show connected. Connected → stripeAccountId + lastBackfill, optional "last N months" `<Select>` (maps backfillMonths; default all-time/none), "Import my customers" → startBackfill → render the existing import progress/done components keyed by the returned jobId; "Disconnect" affordance; the muted "Stripe gives us signups/trials/conversions/cancellations/payment-failures; product-usage still needs the SDK" note. UI primitives only (no native input/select).
- [ ] **`import.tsx`:** wrap the existing CSV flow + the new Stripe tab in the project's `Tabs` primitive (hashSync like settings if that pattern fits — check the Tabs API; tabs `csv` | `stripe`). The CSV flow must be byte-behavior-unchanged (its tests stay green). Default tab `csv`.
- [ ] Verify: `pnpm --filter @ai-revenue-manager/web exec vitest run src/routes/projects src/lib src/components/import` then full `vitest run` + `pnpm turbo check-types` + build. Commit `feat(web): connect-stripe import tab`.

---

### Task 6: Final review + full verification

- [ ] Final whole-branch review (separate reviewer): end-to-end (paste key → connect → backfill → users+events land with welcomeSuppressed/fromImport → triggers eligible); suppression guarantee can't be bypassed; token never logged/returned; CSV path unregressed; reuse-safety of ImportJob.kind default; mapper correctness vs canonical event names.
- [ ] Full suites green; manual note for the user: a real Stripe **test-mode** backfill is the acceptance test before prod.

## Self-Review Notes
- Spec §1→T1+T2, §2→T1+T4, §3→T3, §4→T4 (the suppression flags are asserted in the T4 processor spec), §5→T5.
- The two NON-NEGOTIABLE invariants (`welcomeSuppressed:true`, `fromImport:true`) are pinned by T4 processor-spec assertions — a regression there must fail tests.
- Stripe client construction is wrapped in a factory so every spec mocks it; no test hits Stripe's network.
- Cross-task type: `CanonicalEventInput` defined in T3, consumed in T4.
