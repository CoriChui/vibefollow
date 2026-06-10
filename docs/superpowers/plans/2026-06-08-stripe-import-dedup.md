# Stripe Import — Name Mapping + Light Same-Email Dedup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Stripe import map `customer.name` → `first_name`/`display_name` traits, and collapse multiple Stripe customer objects sharing one email down to the most-recently-created one (no billing-history merge), so a person isn't imported as several tracked users / emailed several times.

**Architecture:** Two changes in the Stripe connector, both Stripe-import-only (the shared `applyUserUpsert` and the `(projectId, externalUserId)` identity model are untouched). (1) In the pure mapper `stripe-event-mapper.ts`: add name traits in `customerToUser` and a new pure `dedupeCustomersByEmail` helper. (2) In `stripe-import.processor.ts`: refactor the customer pass from stream-and-process into collect → dedupe → process over the winners.

**Tech Stack:** NestJS 11 + Prisma 6, Stripe SDK, Jest + ts-jest (api tests run `TZ=UTC`).

**Branch:** `feat/stripe-import-dedup` (already created off `main`).

**Spec:** `docs/superpowers/specs/2026-06-08-stripe-import-dedup-design.md`.

---

## Context the implementer needs (read first)

- `services/api/src/modules/stripe-connector/stripe-event-mapper.ts` — pure mapper. `customerToUser(customer, opts)` (around line 130) currently returns `{ user: { external_user_id: customer.id, traits: { stripe_customer_id: customer.id }, [email], [timezone] }, signupEvent }`. `StripeUserInput` interface is at ~line 49. `import type Stripe from 'stripe'` is already at the top.
- `services/api/src/modules/stripe-connector/stripe-event-mapper.spec.ts` — pure unit tests. Has a `makeCustomer(overrides: Partial<Stripe.Customer> = {})` factory (defaults: `id: 'cus_test001'`, `created: BASE` where `BASE = 1_700_000_000`, `email: 'alice@example.com'`, **no `name`**) and a `describe('customerToUser', ...)` block (~line 203). Use `makeCustomer` for all new fixtures.
- `services/api/src/modules/stripe-connector/stripe-import.processor.ts` — the BullMQ processor. The customer pass is `await stripe.customers.list(listParams).autoPagingEach(async (customer) => { … })` (~line 149); the callback skips deleted customers, runs `this.checkCancelled(jobId)` (throws `CancellationSignal` to break), looks up `subsByCustomer`/`invoicesByCustomer`, calls `customerToUser`, `this.ingest.applyUserUpsert(projectId, userDto, { welcomeSuppressed: true })`, `customerToCanonicalEvents`, per-event `this.ingest.applyEventCreate(projectId, null, eventDto, occurredAtIso, { fromImport: true })`, then `this.prisma.importJob.update({ where: { id: jobId }, data: { rowsCreated, rowsUpdated, rowsErrored } })`. The whole thing is inside a `try { … } catch (err) { /* CancellationSignal / 401 / fatal */ }`.
- `services/api/src/modules/stripe-connector/stripe-import.processor.spec.ts` — has `buildFakeStripe(customers, subscriptions=[], invoices=[])` returning a fake client whose `customers.list().autoPagingEach` iterates the given customers; `applyUserUpsert`/`applyEventCreate` are jest spies on a mock `IngestService`. There's already a two-customer test (`buildFakeStripe([c1, c2], [], [])`).

**Conventions:** Conventional Commits; **NO** Co-Authored-By / AI attribution lines. No `any`. No floating promises. `Stripe.Customer.created` is a Unix-seconds number; `Stripe.Customer.name` is `string | null`.

---

## Task 1: Name traits in `customerToUser`

**Files:**
- Modify: `services/api/src/modules/stripe-connector/stripe-event-mapper.ts`
- Test: `services/api/src/modules/stripe-connector/stripe-event-mapper.spec.ts`

- [ ] **Step 1: Write the failing tests.** Add inside the existing `describe('customerToUser', () => { … })` block in `stripe-event-mapper.spec.ts`:

```ts
  it('maps customer.name to first_name (first token) and display_name (full)', () => {
    const { user } = customerToUser(makeCustomer({ name: 'Jane Doe' }));
    expect(user.traits.first_name).toBe('Jane');
    expect(user.traits.display_name).toBe('Jane Doe');
  });

  it('single-word name sets both first_name and display_name to that word', () => {
    const { user } = customerToUser(makeCustomer({ name: 'Cher' }));
    expect(user.traits.first_name).toBe('Cher');
    expect(user.traits.display_name).toBe('Cher');
  });

  it('trims surrounding whitespace before deriving name traits', () => {
    const { user } = customerToUser(makeCustomer({ name: '  Jane Doe  ' }));
    expect(user.traits.first_name).toBe('Jane');
    expect(user.traits.display_name).toBe('Jane Doe');
  });

  it('omits name traits when name is null', () => {
    const { user } = customerToUser(makeCustomer({ name: null }));
    expect(user.traits.first_name).toBeUndefined();
    expect(user.traits.display_name).toBeUndefined();
    expect(user.traits.stripe_customer_id).toBe('cus_test001');
  });

  it('omits name traits when name is whitespace-only', () => {
    const { user } = customerToUser(makeCustomer({ name: '   ' }));
    expect(user.traits.first_name).toBeUndefined();
    expect(user.traits.display_name).toBeUndefined();
  });
```

- [ ] **Step 2: Run to confirm failure.**

Run: `cd services/api && pnpm exec jest src/modules/stripe-connector/stripe-event-mapper.spec.ts -t customerToUser`
Expected: FAIL — `first_name`/`display_name` undefined for the name cases.

- [ ] **Step 3: Implement.** In `stripe-event-mapper.ts`, replace the opening of `customerToUser` (the `const user: StripeUserInput = { external_user_id: customer.id, traits: { stripe_customer_id: customer.id } };` block, ~lines 134-137) with:

```ts
  const traits: Record<string, unknown> = { stripe_customer_id: customer.id };
  const trimmedName = customer.name?.trim();
  if (trimmedName) {
    traits.first_name = trimmedName.split(/\s+/)[0];
    traits.display_name = trimmedName;
  }
  const user: StripeUserInput = {
    external_user_id: customer.id,
    traits,
  };
```

Leave the existing `if (customer.email) { user.email = customer.email; }` and the metadata-timezone block below it unchanged.

- [ ] **Step 4: Run to confirm pass.**

Run: `cd services/api && pnpm exec jest src/modules/stripe-connector/stripe-event-mapper.spec.ts -t customerToUser`
Expected: PASS (existing customerToUser tests + the 5 new ones).

- [ ] **Step 5: Commit.**

```bash
git add services/api/src/modules/stripe-connector/stripe-event-mapper.ts services/api/src/modules/stripe-connector/stripe-event-mapper.spec.ts
git commit -m "feat(api): map stripe customer.name to first_name/display_name traits"
```

---

## Task 2: `dedupeCustomersByEmail` pure helper

**Files:**
- Modify: `services/api/src/modules/stripe-connector/stripe-event-mapper.ts`
- Test: `services/api/src/modules/stripe-connector/stripe-event-mapper.spec.ts`

- [ ] **Step 1: Write the failing tests.** Add a new top-level `describe` in `stripe-event-mapper.spec.ts` (import `dedupeCustomersByEmail` by adding it to the existing `import { … } from './stripe-event-mapper.js'`):

```ts
describe('dedupeCustomersByEmail', () => {
  it('collapses same-email customers to the most-recently-created one', () => {
    const older = makeCustomer({ id: 'cus_old', email: 'jane@x.io', created: BASE });
    const newer = makeCustomer({ id: 'cus_new', email: 'jane@x.io', created: BASE + DAY });
    const result = dedupeCustomersByEmail([older, newer]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('cus_new');
  });

  it('matches emails case- and whitespace-insensitively', () => {
    const a = makeCustomer({ id: 'cus_a', email: ' Jane@X.io ', created: BASE });
    const b = makeCustomer({ id: 'cus_b', email: 'jane@x.io', created: BASE + DAY });
    expect(dedupeCustomersByEmail([a, b])).toHaveLength(1);
  });

  it('never collapses customers without an email', () => {
    const a = makeCustomer({ id: 'cus_a', email: null, created: BASE });
    const b = makeCustomer({ id: 'cus_b', email: null, created: BASE + DAY });
    const result = dedupeCustomersByEmail([a, b]);
    expect(result).toHaveLength(2);
    expect(result.map((c) => c.id).sort()).toEqual(['cus_a', 'cus_b']);
  });

  it('leaves single-customer emails untouched', () => {
    const a = makeCustomer({ id: 'cus_a', email: 'a@x.io' });
    const b = makeCustomer({ id: 'cus_b', email: 'b@x.io' });
    const result = dedupeCustomersByEmail([a, b]);
    expect(result).toHaveLength(2);
  });

  it('keeps the earlier-iterated customer on a created tie (deterministic)', () => {
    const first = makeCustomer({ id: 'cus_first', email: 'jane@x.io', created: BASE });
    const second = makeCustomer({ id: 'cus_second', email: 'jane@x.io', created: BASE });
    const result = dedupeCustomersByEmail([first, second]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('cus_first');
  });
});
```

- [ ] **Step 2: Run to confirm failure.**

Run: `cd services/api && pnpm exec jest src/modules/stripe-connector/stripe-event-mapper.spec.ts -t dedupeCustomersByEmail`
Expected: FAIL — `dedupeCustomersByEmail is not a function`.

- [ ] **Step 3: Implement.** Add to `stripe-event-mapper.ts` (export it; place it near `customerToUser`):

```ts
/**
 * Collapse multiple Stripe customer objects that share an email down to the
 * single most-recently-created one. Customers without an email are never
 * deduped — each keeps its own identity (we can't match them).
 *
 * "Most recent wins, no merge": the dropped customers' subscriptions/invoices
 * are simply not imported. In a real (dedicated) Stripe account, duplicate
 * customers per email are rare and usually a re-signup, where the newest
 * customer is the right representative.
 */
export function dedupeCustomersByEmail(customers: Stripe.Customer[]): Stripe.Customer[] {
  const winners = new Map<string, Stripe.Customer>();
  for (const c of customers) {
    const email = c.email?.trim().toLowerCase();
    const key = email && email.length > 0 ? `email:${email}` : `id:${c.id}`;
    const current = winners.get(key);
    // Strictly-greater `created` wins → a tie keeps the earlier-iterated
    // customer, so output is deterministic for a stable input order.
    if (!current || c.created > current.created) {
      winners.set(key, c);
    }
  }
  return Array.from(winners.values());
}
```

- [ ] **Step 4: Run to confirm pass.**

Run: `cd services/api && pnpm exec jest src/modules/stripe-connector/stripe-event-mapper.spec.ts -t dedupeCustomersByEmail`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit.**

```bash
git add services/api/src/modules/stripe-connector/stripe-event-mapper.ts services/api/src/modules/stripe-connector/stripe-event-mapper.spec.ts
git commit -m "feat(api): dedupeCustomersByEmail — most-recent customer wins per email"
```

---

## Task 3: Processor — collect → dedupe → process

**Files:**
- Modify: `services/api/src/modules/stripe-connector/stripe-import.processor.ts`
- Test: `services/api/src/modules/stripe-connector/stripe-import.processor.spec.ts`

- [ ] **Step 1: Write the failing test.** Add to `stripe-import.processor.spec.ts` (reuse `buildFakeStripe` + the `applyUserUpsert` spy). Two customers share an email (differing ids + `created`) plus one unique-email customer → only 2 upserts, and the older duplicate is the one dropped:

```ts
  it('dedupes same-email customers — imports only the most-recent of a duplicate pair', async () => {
    const older = makeCustomer({ id: 'cus_old', email: 'dup@x.io', created: BASE });
    const newer = makeCustomer({ id: 'cus_new', email: 'dup@x.io', created: BASE + DAY });
    const unique = makeCustomer({ id: 'cus_uniq', email: 'solo@x.io', created: BASE });
    const fakeStripe = buildFakeStripe([older, newer, unique], [], []);
    getClient.mockResolvedValue(fakeStripe);

    await processor.process(makeJob());

    // 3 listed customers → 2 winners (the older duplicate is dropped).
    expect(applyUserUpsert).toHaveBeenCalledTimes(2);
    const upsertedExternalIds = applyUserUpsert.mock.calls.map(
      (call) => (call[1] as { external_user_id: string }).external_user_id,
    );
    expect(upsertedExternalIds.sort()).toEqual(['cus_new', 'cus_uniq']);
    expect(upsertedExternalIds).not.toContain('cus_old');
  });
```

Match the surrounding tests' helpers: reuse the file's existing `makeCustomer`, `BASE`, `DAY`, `makeJob` (or the existing job-argument pattern used by the neighbouring `processor.process(...)` calls), and the `getClient` / `applyUserUpsert` spies set up in `beforeEach`. If `DAY`/`makeCustomer`/`makeJob` aren't already defined in this spec file, add a local `makeCustomer` mirroring the mapper spec's factory and `const DAY = 86_400; const BASE = 1_700_000_000;`, and build the job argument exactly as the existing passing tests do.

- [ ] **Step 2: Run to confirm failure.**

Run: `cd services/api && pnpm exec jest src/modules/stripe-connector/stripe-import.processor.spec.ts -t "dedupes same-email"`
Expected: FAIL — `applyUserUpsert` called 3 times (no dedup yet).

- [ ] **Step 3: Implement the refactor.** In `stripe-import.processor.ts`:

(a) Add `dedupeCustomersByEmail` to the existing import from the mapper:
```ts
import {
  customerToUser,
  customerToCanonicalEvents,
  dedupeCustomersByEmail,
} from './stripe-event-mapper.js';
```
(match the actual existing import members — add `dedupeCustomersByEmail` to that list).

(b) Replace the single streaming pass

```ts
      await stripe.customers.list(listParams).autoPagingEach(async (customer) => {
        // Skip deleted customers (Stripe can return them in some cases)
        if (customer.deleted) return;

        // Cancellation check between customer batches
        const cancelled = await this.checkCancelled(jobId);
        if (cancelled) {
          this.logger.log({ jobId, projectId }, 'stripe import cancelled mid-flight');
          throw new CancellationSignal();
        }

        try {
          // … per-customer body: subs/invoices lookup, customerToUser, applyUserUpsert,
          //    customerToCanonicalEvents, applyEventCreate loop, importJob.update …
        } catch (err) {
          if (err instanceof CancellationSignal) throw err;
          rowsErrored++;
          this.logger.warn(/* … */, 'error processing stripe customer — continuing');
        }
      });
```

with collect → dedupe → process:

```ts
      // ── Collect all customers (one paginated pass), then dedupe by email ─────
      const allCustomers: Stripe.Customer[] = [];
      await stripe.customers.list(listParams).autoPagingEach(async (customer) => {
        // Skip deleted customers (Stripe can return them in some cases)
        if (customer.deleted) return;

        // Cancellation check during the listing pass
        const cancelled = await this.checkCancelled(jobId);
        if (cancelled) {
          this.logger.log({ jobId, projectId }, 'stripe import cancelled mid-flight');
          throw new CancellationSignal();
        }
        allCustomers.push(customer);
      });

      // Collapse multiple Stripe customer objects sharing one email to the
      // most-recently-created one (no billing-history merge — the dropped
      // customers' subs/invoices are simply not processed).
      const winners = dedupeCustomersByEmail(allCustomers);
      this.logger.log(
        { jobId, projectId, listed: allCustomers.length, deduped: winners.length },
        'stripe import: deduped customers by email',
      );

      // ── Process the deduped winners ─────────────────────────────────────────
      for (const customer of winners) {
        const cancelled = await this.checkCancelled(jobId);
        if (cancelled) {
          this.logger.log({ jobId, projectId }, 'stripe import cancelled mid-flight');
          throw new CancellationSignal();
        }

        try {
          // … the EXISTING per-customer body, verbatim: subsByCustomer/invoicesByCustomer
          //    lookup, customerToUser, applyUserUpsert({ welcomeSuppressed: true }),
          //    customerToCanonicalEvents, the applyEventCreate({ fromImport: true }) loop,
          //    and the importJob.update progress write …
        } catch (err) {
          if (err instanceof CancellationSignal) throw err;
          rowsErrored++;
          this.logger.warn(
            { jobId, customerId: customer.id, err: err instanceof Error ? err.message : String(err) },
            'error processing stripe customer — continuing',
          );
        }
      }
```

Keep the per-customer body byte-identical to today's — only its enclosing control flow changes (from `autoPagingEach` callback to `for…of` over `winners`). The outer `try { … } catch (err) { /* CancellationSignal / 401 / fatal */ }` stays exactly as is, so a `CancellationSignal` thrown from either the listing pass or the processing loop is still caught and handled identically. The `subsByCustomer` / `invoicesByCustomer` bulk maps are built before this block, unchanged; a dropped customer's entries simply stay unread.

- [ ] **Step 4: Run to confirm pass.**

Run: `cd services/api && pnpm exec jest src/modules/stripe-connector/stripe-import.processor.spec.ts`
Expected: PASS — the new dedup test plus all existing processor tests (single-customer processing, welcomeSuppressed, fromImport ordering, cancellation, 401, etc.).

- [ ] **Step 5: Typecheck + full connector suite + commit.**

Run: `pnpm turbo check-types --filter=@ai-revenue-manager/api` → clean.
Run: `cd services/api && pnpm exec jest src/modules/stripe-connector` → all green.

```bash
git add services/api/src/modules/stripe-connector/stripe-import.processor.ts services/api/src/modules/stripe-connector/stripe-import.processor.spec.ts
git commit -m "feat(api): stripe import dedupes customers by email before processing"
```

---

## Task 4: Verification + final review

- [ ] **Step 1: Gates.**

Run:
```
cd services/api && pnpm exec jest src/modules/stripe-connector
pnpm turbo check-types --filter=@ai-revenue-manager/api
pnpm turbo lint --filter=@ai-revenue-manager/api
```
All green.

- [ ] **Step 2: Final review.** Dispatch a reviewer over `git diff main...feat/stripe-import-dedup` asserting: name traits only added when `customer.name` is non-empty (no `Hi {{first_name}}`-style regressions — empty name leaves traits at just `stripe_customer_id`); `dedupeCustomersByEmail` never collapses no-email customers and is deterministic; the processor refactor preserves the NON-NEGOTIABLE invariants (`applyUserUpsert` always `{ welcomeSuppressed: true }`, `applyEventCreate` always `{ fromImport: true }`, events in ascending `occurredAt` order) and the cancellation/401 handling; the shared `applyUserUpsert` / `(projectId, externalUserId)` model is untouched; no `any`, no floating promises.

- [ ] **Step 3 (optional, manual):** Reset the local DB and re-run the Stripe import against the connected account; confirm tracked-user count drops to the distinct-email count and that imported users now carry `first_name` where the Stripe customer had a `name`. (Skip if not exercising the live import.)

---

## Self-Review Notes

- **Spec coverage:** name mapping → Task 1; `dedupeCustomersByEmail` (most-recent wins, no-email never collapsed, case/whitespace-insensitive, deterministic ties) → Task 2; collect→dedupe→process integration + no-history-merge → Task 3; verification + invariants → Task 4. Non-goals (shared identity untouched, no backfill, no product scoping, no cross-source resolution) are respected — no task touches `applyUserUpsert`, the schema, or adds product filters.
- **Type consistency:** `dedupeCustomersByEmail(customers: Stripe.Customer[]): Stripe.Customer[]` — same signature in Task 2 (def), Task 3 (mapper import + processor usage). Trait keys `first_name` / `display_name` match the generator's merge-tag context. `Stripe.Customer.created` used as a number throughout; `customer.name` treated as `string | null`.
- **No placeholders:** every code step shows real code; the one "verbatim existing body" reference in Task 3 is the deliberate instruction to MOVE unchanged code, not a content gap — the surrounding control flow is fully specified.
