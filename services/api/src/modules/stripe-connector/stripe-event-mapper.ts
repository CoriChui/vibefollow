/**
 * stripe-event-mapper.ts
 *
 * Pure, network-free functions that translate Stripe object shapes into the
 * canonical lifecycle events consumed by the ingest layer.
 *
 * Canonical event names are imported directly from `@ai-revenue-manager/shared`
 * to guarantee exact string matching — never compare or hardcode the strings
 * locally; always reference `STANDARD_EVENT_NAMES` or `StandardEventName`.
 *
 * Output objects are shaped to feed `IngestService.applyUserUpsert` /
 * `applyEventCreate` in the processor (Task 4). The processor is responsible
 * for adding `welcomeSuppressed: true` and `fromImport: true` — those flags are
 * NOT applied here; this file is scope-limited to pure data mapping.
 */

import type Stripe from 'stripe';
import { type StandardEventName } from '@ai-revenue-manager/shared';

// ── Public types ──────────────────────────────────────────────────────────────

/**
 * Canonical representation of a lifecycle event produced by this mapper.
 * The processor turns this into `EventCreateDto` + an ISO timestamp string.
 *
 * `name` is constrained to the canonical names defined in
 * `packages/shared/src/lifecycle.ts` — a compile-time guarantee that no
 * unmapped string can slip through.
 *
 * NOTE: there is intentionally no user identifier on this shape. The
 * identifier (`external_user_id` = the Stripe customer id) is supplied by the
 * caller — the T4 processor must use `customerToCanonicalEvents` (which holds
 * the customer) as its assembly path and thread `customer.id` into each
 * resulting `EventCreateDto`.
 */
export interface CanonicalEventInput {
  name: StandardEventName;
  /** Unix timestamp (seconds) for when the event logically occurred. */
  occurredAtUnix: number;
  /** Event-specific properties forwarded to the trigger engine. */
  properties: Record<string, unknown>;
}

/**
 * User-shaped object intended for `IngestService.applyUserUpsert`.
 * Optional fields are omitted (not null) when the value is not derivable
 * from Stripe — preserves whatever the caller already stored.
 */
export interface StripeUserInput {
  external_user_id: string;
  email?: string;
  timezone?: string;
  traits: Record<string, unknown>;
}

// ── Internal helpers ──────────────────────────────────────────────────────────

/**
 * Returns the first subscription item's price, if present.
 * Handles both inline `ApiList<SubscriptionItem>` and an already-resolved array.
 */
function firstItemPrice(sub: Stripe.Subscription): Stripe.Price | null {
  const items = sub.items?.data;
  if (!items || items.length === 0) return null;
  const item = items[0];
  return item?.price ?? null;
}

/**
 * Resolves a plan/product label from a Price object in priority order:
 *   1. price.nickname
 *   2. product.name (only when the product is expanded)
 *   3. price.id  (fallback that is always available)
 */
function resolvePlanLabel(price: Stripe.Price | null): string {
  if (!price) return 'unknown';
  if (price.nickname) return price.nickname;
  const product = price.product;
  if (product && typeof product === 'object' && !('deleted' in product)) {
    const p = product;
    if (p.name) return p.name;
  }
  return price.id;
}

/**
 * Derives the MRR (in pence/cents — same currency minor unit as Stripe) for a
 * subscription from its first item's price.  Returns 0 when indeterminate.
 *
 * For simplicity MRR normalisation:
 *   - monthly → unit_amount as-is
 *   - yearly  → unit_amount / 12
 *   - weekly  → unit_amount * 52 / 12  (approx)
 *   - daily   → unit_amount * 365 / 12 (approx)
 */
function computeMrr(price: Stripe.Price | null): number {
  if (!price) return 0;
  const recurring = price.recurring;
  if (!recurring) return 0;
  const amount = price.unit_amount ?? 0;
  const { interval, interval_count } = recurring;
  // Normalise to a per-month figure
  const unitsPerMonth =
    interval === 'month'
      ? 1 / interval_count
      : interval === 'year'
        ? 1 / (interval_count * 12)
        : interval === 'week'
          ? 52 / 12 / interval_count
          : interval === 'day'
            ? 365 / 12 / interval_count
            : 1; // unknown — treat as monthly
  return Math.round(amount * unitsPerMonth);
}

// ── Public functions ──────────────────────────────────────────────────────────

/**
 * Maps a Stripe `Customer` to a user upsert input plus a `user_signed_up`
 * canonical event.
 *
 * Window clamping: if `opts.windowStartUnix` is provided and
 * `customer.created` is older than that boundary, the signup event's
 * `occurredAtUnix` is clamped to `windowStartUnix`.  This prevents the event
 * from appearing before the backfill window while still generating one signup
 * per customer.
 *
 * Email is omitted when null (Stripe allows customers without one).
 */
export function customerToUser(
  customer: Stripe.Customer,
  opts: { windowStartUnix?: number } = {},
): { user: StripeUserInput; signupEvent: CanonicalEventInput } {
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

  if (customer.email) {
    user.email = customer.email;
  }

  // Stripe does not natively expose a timezone on the customer object.
  // If a caller has enriched metadata with a 'timezone' key, propagate it.
  const metaTimezone = customer.metadata?.['timezone'];
  if (metaTimezone && typeof metaTimezone === 'string') {
    user.timezone = metaTimezone;
  }

  const rawCreatedUnix = customer.created;
  const clampedUnix =
    opts.windowStartUnix !== undefined && rawCreatedUnix < opts.windowStartUnix
      ? opts.windowStartUnix
      : rawCreatedUnix;

  const signupEvent: CanonicalEventInput = {
    name: 'user_signed_up',
    occurredAtUnix: clampedUnix,
    properties: { source: 'stripe' },
  };

  return { user, signupEvent };
}

/**
 * Derives canonical lifecycle events from a single Stripe `Subscription`.
 *
 * A subscription can span multiple lifecycle phases; a single call may
 * produce several events (e.g. trial_started → subscription_changed →
 * subscription_cancelled).  The returned array is not sorted — sorting is
 * delegated to `customerToCanonicalEvents`.
 *
 * Mapping rules (from spec §3):
 *
 * | Condition                              | Event                 | occurredAt            |
 * |----------------------------------------|-----------------------|-----------------------|
 * | status === 'trialing' OR trial_start   | trial_started         | trial_start           |
 * | status === 'active' (or trial→active)  | subscription_changed  | current_period_start  |
 * | canceled_at set                        | subscription_cancelled| canceled_at           |
 */
/**
 * Maps a Stripe billing interval string to the canonical interval accepted by
 * the ingest denormalizer's planInterval validator.
 *
 * Ingest accepts: 'monthly' | 'yearly' | 'lifetime'  (see ingest.service.ts)
 *
 * week / day have no canonical mapping — return undefined so the denorm omits
 * planInterval rather than storing an invalid value (mrr is still correct).
 */
function toCanonicalInterval(stripeInterval: string | undefined): 'monthly' | 'yearly' | undefined {
  if (stripeInterval === 'month') return 'monthly';
  if (stripeInterval === 'year') return 'yearly';
  return undefined; // week / day / unknown → omit from denorm
}

export function subscriptionToEvents(sub: Stripe.Subscription): CanonicalEventInput[] {
  const events: CanonicalEventInput[] = [];
  const price = firstItemPrice(sub);
  const plan = resolvePlanLabel(price);
  const canonicalInterval = toCanonicalInterval(price?.recurring?.interval);
  const mrr = computeMrr(price);

  // ── trial_started ─────────────────────────────────────────────────────────
  // Emit when the subscription is/was in trial.
  //
  // The live `trial_expiring` trigger (TrialUrgencyRule /
  // trial-urgency.rule.ts) reads `properties.trialDays` (an integer number of
  // days) and derives trial_ends_at = event.occurredAt + trialDays. It DROPS
  // any trial_started event whose trialDays is not a number — so emitting only
  // `trial_end_date` (a Unix timestamp) silently disables trial_expiring for
  // every Stripe-imported customer. We therefore emit `trialDays` as the
  // rule-read property, computed as the integer days between trial_start and
  // trial_end. `trial_end_date` is kept alongside as a harmless extra.
  //
  // Guard: trialDays can only be derived when BOTH trial_start and trial_end
  // are present. If either is missing we cannot compute a valid trial window,
  // so we omit the trial_started event entirely (never emit NaN trialDays).
  const trialStart = sub.trial_start;
  const trialEnd = sub.trial_end;
  if ((sub.status === 'trialing' || trialStart != null) && trialStart != null && trialEnd != null) {
    const trialDays = Math.round((trialEnd - trialStart) / 86_400);
    events.push({
      name: 'trial_started',
      occurredAtUnix: trialStart,
      properties: {
        plan,
        // trialDays is the property the trial_expiring rule actually reads.
        trialDays,
        // trial_end_date kept as a harmless extra (raw Stripe trial_end Unix ts).
        trial_end_date: trialEnd,
      },
    });
  }

  // ── subscription_changed ─────────────────────────────────────────────────
  // Emit for any subscription that reached (or passed through) a paid/active
  // relationship: active, past_due, unpaid (paid at some point), canceled
  // (was active before cancellation), paused.
  //
  // Deliberately EXCLUDED for MVP: 'trialing' (no payment yet — handled by
  // trial_started above), 'incomplete' and 'incomplete_expired' (the initial
  // payment never succeeded, so there was never a real conversion to report).
  const activeStatuses: Array<Stripe.Subscription.Status> = [
    'active',
    'past_due',
    'unpaid',
    'canceled',
    'paused',
  ];
  if (activeStatuses.includes(sub.status)) {
    // `to` is what the ingest denormalizer reads for planName (props.to).
    // `interval` must be 'monthly' | 'yearly' for planInterval to be stored.
    // `plan` is kept as a readable alias for debugging / future consumers.
    events.push({
      name: 'subscription_changed',
      occurredAtUnix: sub.current_period_start,
      properties: {
        to: plan,
        plan, // alias — ingest ignores this field; kept for readability
        ...(canonicalInterval !== undefined ? { interval: canonicalInterval } : {}),
        mrr,
      },
    });
  }

  // ── subscription_cancelled ───────────────────────────────────────────────
  // Emit when a cancellation timestamp is recorded.
  if (sub.canceled_at != null) {
    events.push({
      name: 'subscription_cancelled',
      occurredAtUnix: sub.canceled_at,
      properties: {
        plan,
        // Stripe may expose cancellation_details — include feedback/reason if present.
        ...(sub.cancellation_details?.reason ? { reason: sub.cancellation_details.reason } : {}),
      },
    });
  }

  return events;
}

/**
 * Derives `payment_failed` canonical events from a Stripe `Invoice`.
 *
 * An invoice signals a failed payment when:
 *   - `status === 'open'` AND `attempt_count > 0`  (open = unpaid, retrying)
 *   - OR `status === 'uncollectible'`               (Stripe gave up)
 *
 * `occurredAt` is the time of the last finalisation (when Stripe made the
 * final attempt) or falls back to `invoice.created`.
 *
 * Properties forwarded:
 *   - `invoice_id` — for correlation / de-dup in the trigger layer
 *   - `amount`     — `amount_due` in minor units (0 when not set)
 *   - `reason`     — `last_finalization_error.message` when available
 */
export function invoiceToEvents(invoice: Stripe.Invoice): CanonicalEventInput[] {
  const isOpen = invoice.status === 'open';
  const isUncollectible = invoice.status === 'uncollectible';
  const hasAttempts = (invoice.attempt_count ?? 0) > 0;

  if (!((isOpen && hasAttempts) || isUncollectible)) {
    return [];
  }

  // Prefer status_transitions.finalized_at as the time the last payment
  // attempt was made; fall back to invoice.created.
  const occurredAtUnix = invoice.status_transitions?.finalized_at ?? invoice.created;

  const reason = invoice.last_finalization_error?.message ?? undefined;

  return [
    {
      name: 'payment_failed',
      occurredAtUnix,
      properties: {
        invoice_id: invoice.id,
        amount: invoice.amount_due ?? 0,
        ...(reason !== undefined ? { reason } : {}),
      },
    },
  ];
}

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
    if (!current || c.created > current.created) {
      winners.set(key, c);
    }
  }
  return Array.from(winners.values());
}

/**
 * Assembly helper: collects ALL canonical events for one customer
 * (signup + subscriptions + invoices) and returns them sorted ascending by
 * `occurredAtUnix` so the processor writes them in chronological order,
 * which is required for correct trigger watermarking.
 */
export function customerToCanonicalEvents(
  customer: Stripe.Customer,
  subscriptions: Stripe.Subscription[],
  invoices: Stripe.Invoice[],
  opts: { windowStartUnix?: number } = {},
): CanonicalEventInput[] {
  const { signupEvent } = customerToUser(customer, opts);

  const subEvents = subscriptions.flatMap((sub) => subscriptionToEvents(sub));
  const invoiceEvents = invoices.flatMap((inv) => invoiceToEvents(inv));

  const all = [signupEvent, ...subEvents, ...invoiceEvents];

  // Sort ascending so ingest writes them in chronological order.
  all.sort((a, b) => a.occurredAtUnix - b.occurredAtUnix);

  return all;
}
