# Stripe Import — Name Mapping + Light Same-Email Dedup

**Date:** 2026-06-08
**Status:** Design — approved verbally, pending written review
**Branch:** `feat/stripe-import-dedup`

## Problem

The Stripe import creates one `TrackedUser` per Stripe customer object, keyed on `external_user_id = customer.id`, and stores only `traits = { stripe_customer_id }`. Two consequences observed against a connected account (the shared kaonstudio account: Vibefollow / VibeReception / getVibeMotion / StartClaw / OpenClaw products in one Stripe account):

1. **No name personalization.** `customer.name` is discarded, so imported users have no `first_name` trait. Observed: 0 of 261 imported users have a `first_name`; every generated email uses the generic-greeting fallback.
2. **Duplicate users → duplicate emails.** Multiple Stripe customer objects share one email (a person who transacted with several products in the shared account). Observed: 261 user rows for 243 distinct emails — up to 4 customers per email — so the same inbox would receive up to 4 onboarding emails.

The duplication is **largely a shared-account test artifact**: a real Vibefollow customer connects their own dedicated Stripe account where multi-customer-per-email is the rare exception (re-signups, guest checkout, manual customer creation). So the heavy "merge billing histories" approach is out of scope (YAGNI). This spec covers the always-correct name fix plus a cheap dedup as insurance for the occasional real duplicate.

## Non-goals

- **No change to the shared identity model.** `TrackedUser` stays unique on `(projectId, externalUserId)`; `IngestService.applyUserUpsert` is untouched. API and CSV ingestion are unaffected. This fix is Stripe-import-only.
- **No billing-history merge.** When duplicates collapse, the dropped customers' subscriptions/invoices are NOT imported (most-recent customer wins outright).
- **No product/price scoping.** Restricting a project's import to chosen products is a separate, larger feature (founder onboarding config) and is deferred.
- **No backfill.** The existing 261 rows are shared-account test data; this is fix-forward only. Re-import (after a local reset) to observe the effect.
- **No cross-source identity resolution.** Collapsing a Stripe user with an API/CSV user of the same email is out of scope.

## Design

### 1. Name mapping — `customerToUser` (`services/api/src/modules/stripe-connector/stripe-event-mapper.ts`)

Derive name traits from `customer.name` when present (Stripe customers carry a nullable `name` string). These feed the generator's existing merge-tag context, which reads `traits['first_name']` and `traits['display_name']`.

```ts
const traits: Record<string, unknown> = { stripe_customer_id: customer.id };
const trimmedName = customer.name?.trim();
if (trimmedName) {
  traits.first_name = trimmedName.split(/\s+/)[0]; // "Jane Doe" → "Jane"
  traits.display_name = trimmedName;               // full name
}
const user: StripeUserInput = {
  external_user_id: customer.id,
  traits,
};
```

- No name (null / empty / whitespace-only) → traits unchanged (just `stripe_customer_id`); the generic-greeting fallback already handles this.
- Single-word name → `first_name` and `display_name` are both that word.
- The existing `email` and `timezone`-from-metadata logic below this block is unchanged.

### 2. Light same-email dedup — pure helper in the mapper

A new pure function, unit-testable in isolation (no Stripe SDK calls):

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
  // Keyed identity: lowercased+trimmed email when present, else a per-customer
  // sentinel (`id:<customerId>`) so no-email customers never collapse together.
  const winners = new Map<string, Stripe.Customer>();
  for (const c of customers) {
    const email = c.email?.trim().toLowerCase();
    const key = email && email.length > 0 ? `email:${email}` : `id:${c.id}`;
    const current = winners.get(key);
    // Strictly-greater `created` wins → ties keep the earlier-iterated customer
    // (deterministic given a stable input order).
    if (!current || c.created > current.created) {
      winners.set(key, c);
    }
  }
  return Array.from(winners.values());
}
```

Properties:
- Multi-customer email → exactly one survivor, the max-`created`.
- No-email customers → all retained (one entry each, keyed by id).
- Email match is case-insensitive and whitespace-insensitive.
- Single-customer emails pass through unchanged.
- Deterministic: on a `created` tie, the earlier element in the input array wins.

### 3. Processor integration — `StripeImportProcessor` (`stripe-import.processor.ts`)

Today the processor streams `stripe.customers.list(...).autoPagingEach(async (customer) => { …upsert + events… })`, processing each customer inline. Dedup needs the full customer set to pick per-email winners, so the customer pass splits into **collect → dedupe → process**:

1. **Collect:** `autoPagingEach` pushes each non-deleted customer into a local `customers: Stripe.Customer[]` (retain the existing `customer.deleted` skip and the per-batch `checkCancelled` cancellation check during collection — throwing `CancellationSignal` as today).
2. **Dedupe:** `const winners = dedupeCustomersByEmail(customers);` Log the collapse, e.g. `{ jobId, projectId, listed: customers.length, deduped: winners.length }`.
3. **Process:** `for (const customer of winners) { … }` containing the existing per-customer body verbatim — subs/invoices lookup from the bulk maps, `customerToUser`, `applyUserUpsert({ welcomeSuppressed: true })`, `customerToCanonicalEvents`, per-event `applyEventCreate(..., { fromImport: true })`, and the `importJob` progress update. Keep a `checkCancelled` call at the top of the loop body so mid-flight cancellation still breaks promptly.

The subscriptions/invoices bulk maps (`subsByCustomer`, `invoicesByCustomer`) are built exactly as before. A losing customer's subs/invoices stay in those maps but are never looked up (no winner iterates them) — that is the intended "no merge" behavior.

Memory note: buffering the customer list mirrors the existing buffering of all subscriptions and invoices, so the import's memory profile is unchanged in shape.

## Testing

**`stripe-event-mapper.spec.ts` (extend):**
- `customerToUser`: `name: 'Jane Doe'` → `traits.first_name === 'Jane'`, `traits.display_name === 'Jane Doe'`; `name: 'Cher'` → both `'Cher'`; `name: null` and `name: '   '` → traits have only `stripe_customer_id` (no `first_name`/`display_name`); leading/trailing whitespace trimmed.
- `dedupeCustomersByEmail`:
  - three customers same email, differing `created` → returns one, the max-`created`.
  - case/whitespace-insensitive match (`' Jane@X.io '` vs `jane@x.io`) collapse together.
  - two customers, no email → both retained.
  - single-customer emails → unchanged, all retained.
  - `created` tie → earlier-iterated customer retained (deterministic).

**`stripe-import.processor.spec.ts` (extend):** with a stubbed Stripe client returning two customers that share an email (different ids, different `created`) plus one unique-email customer, assert `applyUserUpsert` is called for the newest-of-the-pair and the unique one (2 upserts, not 3), and that the dropped customer's events are not written.

## Files

- Modify: `services/api/src/modules/stripe-connector/stripe-event-mapper.ts` — name traits in `customerToUser`; add `dedupeCustomersByEmail`.
- Modify: `services/api/src/modules/stripe-connector/stripe-import.processor.ts` — collect → dedupe → process.
- Modify: `services/api/src/modules/stripe-connector/stripe-event-mapper.spec.ts` — `customerToUser` name cases + `dedupeCustomersByEmail` cases.
- Modify: `services/api/src/modules/stripe-connector/stripe-import.processor.spec.ts` — duplicate-email collapse.

## Risks / tradeoffs

- **Most-recent-wins can pick a less-active customer.** If a person's newest customer object is a cancelled re-signup while an older one holds the active subscription, the import represents them by the newer (cancelled) customer and omits the active sub. Accepted: rare in dedicated accounts, and the explicit "no merge" choice. Documented in the helper.
- **Cross-source duplicates remain.** A Stripe-imported user and an API/CSV user with the same email still produce two rows. Out of scope.
