/**
 * stripe-event-mapper.spec.ts
 *
 * Pure unit tests for the Stripe → canonical-event mapping layer.
 * No network, no NestJS, no DB — plain objects typed with Stripe types.
 *
 * Fixture strategy: hand-built objects using realistic Unix timestamps.
 * All timestamps are in seconds (Stripe convention).
 *
 * Reference epoch:
 *   BASE = 1_700_000_000  (2023-11-14T22:13:20Z)
 *   All deltas are expressed as ± human-readable offsets.
 */

import type Stripe from 'stripe';
import {
  customerToUser,
  subscriptionToEvents,
  invoiceToEvents,
  customerToCanonicalEvents,
  dedupeCustomersByEmail,
} from './stripe-event-mapper.js';
import { STANDARD_EVENT_NAMES } from '@ai-revenue-manager/shared';

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

const DAY = 86_400; // seconds
const BASE = 1_700_000_000; // 2023-11-14T22:13:20Z

/** Minimal Stripe.Customer fixture. */
function makeCustomer(overrides: Partial<Stripe.Customer> = {}): Stripe.Customer {
  return {
    id: 'cus_test001',
    object: 'customer',
    created: BASE,
    email: 'alice@example.com',
    livemode: false,
    metadata: {},
    balance: 0,
    currency: null,
    default_source: null,
    delinquent: false,
    description: null,
    discount: null,
    invoice_prefix: 'ABCDEF',
    invoice_settings: {
      custom_fields: null,
      default_payment_method: null,
      footer: null,
      rendering_options: null,
    },
    preferred_locales: [],
    shipping: null,
    tax_exempt: 'none',
    test_clock: null,
    ...overrides,
  } as unknown as Stripe.Customer;
}

/** Minimal Stripe.Price fixture. */
function makePrice(overrides: Partial<Stripe.Price> = {}): Stripe.Price {
  return {
    id: 'price_001',
    object: 'price',
    active: true,
    billing_scheme: 'per_unit',
    created: BASE,
    currency: 'usd',
    custom_unit_amount: null,
    livemode: false,
    lookup_key: null,
    metadata: {},
    nickname: 'Pro Monthly',
    product: 'prod_001',
    recurring: {
      interval: 'month',
      interval_count: 1,
      trial_period_days: null,
      usage_type: 'licensed',
      aggregate_usage: null,
      meter: null,
    },
    tax_behavior: 'unspecified',
    tiers_mode: null,
    transform_quantity: null,
    type: 'recurring',
    unit_amount: 2900, // $29.00
    unit_amount_decimal: '2900',
    ...overrides,
  } as unknown as Stripe.Price;
}

/** Minimal Stripe.SubscriptionItem containing the given price. */
function makeSubItem(price: Stripe.Price): Stripe.SubscriptionItem {
  return {
    id: 'si_001',
    object: 'subscription_item',
    created: BASE,
    metadata: {},
    price,
    quantity: 1,
    subscription: 'sub_001',
    tax_rates: [],
  } as unknown as Stripe.SubscriptionItem;
}

/** Build a minimal `ApiList` wrapper around an array of items. */
function apiList<T>(data: T[]): Stripe.ApiList<T> {
  return {
    object: 'list',
    data,
    has_more: false,
    url: '',
  };
}

/** Minimal Stripe.Subscription fixture. */
function makeSubscription(overrides: Partial<Stripe.Subscription> = {}): Stripe.Subscription {
  const price = makePrice();
  return {
    id: 'sub_001',
    object: 'subscription',
    created: BASE,
    start_date: BASE,
    current_period_start: BASE + 30 * DAY,
    current_period_end: BASE + 60 * DAY,
    status: 'active',
    customer: 'cus_test001',
    canceled_at: null,
    cancel_at: null,
    cancel_at_period_end: false,
    trial_start: null,
    trial_end: null,
    items: apiList([makeSubItem(price)]),
    livemode: false,
    metadata: {},
    collection_method: 'charge_automatically',
    ...overrides,
  } as unknown as Stripe.Subscription;
}

/** Minimal Stripe.Invoice fixture. */
function makeInvoice(overrides: Partial<Stripe.Invoice> = {}): Stripe.Invoice {
  return {
    id: 'in_001',
    object: 'invoice',
    created: BASE + 5 * DAY,
    status: 'open',
    attempt_count: 1,
    attempted: true,
    amount_due: 2900,
    amount_paid: 0,
    amount_remaining: 2900,
    customer: 'cus_test001',
    livemode: false,
    metadata: {},
    status_transitions: {
      finalized_at: BASE + 6 * DAY,
      marked_uncollectible_at: null,
      paid_at: null,
      voided_at: null,
    },
    last_finalization_error: null,
    ...overrides,
  } as unknown as Stripe.Invoice;
}

// ─────────────────────────────────────────────────────────────────────────────
// Canonical-name contract tests
// ─────────────────────────────────────────────────────────────────────────────

describe('canonical event names', () => {
  it('maps to names present in STANDARD_EVENT_NAMES from shared', () => {
    const customer = makeCustomer();
    const sub = makeSubscription({
      status: 'trialing',
      trial_start: BASE,
      trial_end: BASE + 14 * DAY,
    });
    const invoice = makeInvoice({ status: 'open', attempt_count: 1 });

    const { signupEvent } = customerToUser(customer);
    const subEvents = subscriptionToEvents(sub);
    const invEvents = invoiceToEvents(invoice);

    const allNames = [
      signupEvent.name,
      ...subEvents.map((e) => e.name),
      ...invEvents.map((e) => e.name),
    ];

    for (const name of allNames) {
      expect(STANDARD_EVENT_NAMES).toContain(name);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// customerToUser
// ─────────────────────────────────────────────────────────────────────────────

describe('customerToUser', () => {
  it('sets external_user_id to customer.id', () => {
    const { user } = customerToUser(makeCustomer({ id: 'cus_abc' }));
    expect(user.external_user_id).toBe('cus_abc');
  });

  it('includes stripe_customer_id in traits', () => {
    const { user } = customerToUser(makeCustomer({ id: 'cus_abc' }));
    expect(user.traits).toMatchObject({ stripe_customer_id: 'cus_abc' });
  });

  it('includes email when present', () => {
    const { user } = customerToUser(makeCustomer({ email: 'test@example.com' }));
    expect(user.email).toBe('test@example.com');
  });

  it('omits email field when customer.email is null', () => {
    const { user } = customerToUser(makeCustomer({ email: null }));
    expect(Object.prototype.hasOwnProperty.call(user, 'email')).toBe(false);
  });

  it('picks up timezone from metadata when present', () => {
    const { user } = customerToUser(makeCustomer({ metadata: { timezone: 'America/New_York' } }));
    expect(user.timezone).toBe('America/New_York');
  });

  it('omits timezone when metadata has no timezone key', () => {
    const { user } = customerToUser(makeCustomer({ metadata: {} }));
    expect(Object.prototype.hasOwnProperty.call(user, 'timezone')).toBe(false);
  });

  it('emits user_signed_up event at customer.created', () => {
    const { signupEvent } = customerToUser(makeCustomer({ created: BASE }));
    expect(signupEvent.name).toBe('user_signed_up');
    expect(signupEvent.occurredAtUnix).toBe(BASE);
  });

  it('includes source:stripe in signup event properties', () => {
    const { signupEvent } = customerToUser(makeCustomer());
    expect(signupEvent.properties).toMatchObject({ source: 'stripe' });
  });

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

  describe('window clamping', () => {
    it('clamps signup to windowStartUnix when customer is older than the window', () => {
      const windowStart = BASE + 10 * DAY;
      const { signupEvent } = customerToUser(makeCustomer({ created: BASE }), {
        windowStartUnix: windowStart,
      });
      expect(signupEvent.occurredAtUnix).toBe(windowStart);
    });

    it('does NOT clamp when customer was created after the window start', () => {
      const windowStart = BASE - 5 * DAY;
      const { signupEvent } = customerToUser(makeCustomer({ created: BASE }), {
        windowStartUnix: windowStart,
      });
      expect(signupEvent.occurredAtUnix).toBe(BASE);
    });

    it('does NOT clamp when no window is specified', () => {
      const { signupEvent } = customerToUser(makeCustomer({ created: BASE }), {});
      expect(signupEvent.occurredAtUnix).toBe(BASE);
    });

    it('clamps exactly when customer.created === windowStartUnix', () => {
      const { signupEvent } = customerToUser(makeCustomer({ created: BASE }), {
        windowStartUnix: BASE,
      });
      expect(signupEvent.occurredAtUnix).toBe(BASE);
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// subscriptionToEvents
// ─────────────────────────────────────────────────────────────────────────────

describe('subscriptionToEvents', () => {
  describe('active subscription (no trial)', () => {
    it('emits subscription_changed at current_period_start', () => {
      const sub = makeSubscription({
        status: 'active',
        current_period_start: BASE + 30 * DAY,
      });
      const events = subscriptionToEvents(sub);
      const changed = events.find((e) => e.name === 'subscription_changed');
      expect(changed).toBeDefined();
      expect(changed!.occurredAtUnix).toBe(BASE + 30 * DAY);
    });

    it('subscription_changed properties include to, interval (canonical), and mrr — aligned with ingest denorm', () => {
      // The ingest denormalizer (ingest.service.ts) reads:
      //   planName   ← props.to        (string)
      //   planInterval ← props.interval ∈ ['monthly','yearly','lifetime']
      //   planMrr    ← props.mrr       (number)
      // Stripe emits 'month'/'year' — mapper must convert to 'monthly'/'yearly'.
      const price = makePrice({
        nickname: 'Pro Monthly',
        unit_amount: 4900,
        recurring: {
          interval: 'month',
          interval_count: 1,
          trial_period_days: null,
          usage_type: 'licensed',
          aggregate_usage: null,
          meter: null,
        },
      });
      const sub = makeSubscription({
        status: 'active',
        items: apiList([makeSubItem(price)]),
      });
      const events = subscriptionToEvents(sub);
      const changed = events.find((e) => e.name === 'subscription_changed')!;
      expect(changed.properties).toMatchObject({
        to: 'Pro Monthly', // what ingest reads for planName
        interval: 'monthly', // canonical form accepted by ingest validator
        mrr: 4900,
      });
    });

    it('subscription_changed maps Stripe "year" interval to canonical "yearly"', () => {
      const price = makePrice({
        nickname: 'Pro Annual',
        unit_amount: 48000,
        recurring: {
          interval: 'year',
          interval_count: 1,
          trial_period_days: null,
          usage_type: 'licensed',
          aggregate_usage: null,
          meter: null,
        },
      });
      const sub = makeSubscription({
        status: 'active',
        items: apiList([makeSubItem(price)]),
      });
      const changed = subscriptionToEvents(sub).find((e) => e.name === 'subscription_changed')!;
      expect(changed.properties.interval).toBe('yearly');
      expect(changed.properties.to).toBe('Pro Annual');
    });

    it('subscription_changed omits interval for week/day Stripe intervals (no canonical mapping)', () => {
      const price = makePrice({
        nickname: 'Weekly Plan',
        unit_amount: 1000,
        recurring: {
          interval: 'week' as Stripe.Price.Recurring.Interval,
          interval_count: 1,
          trial_period_days: null,
          usage_type: 'licensed',
          aggregate_usage: null,
          meter: null,
        },
      });
      const sub = makeSubscription({
        status: 'active',
        items: apiList([makeSubItem(price)]),
      });
      const changed = subscriptionToEvents(sub).find((e) => e.name === 'subscription_changed')!;
      // interval must NOT be present — denorm would store null for a non-canonical string
      expect(Object.prototype.hasOwnProperty.call(changed.properties, 'interval')).toBe(false);
    });

    it('does NOT emit trial_started when status is active and trial_start is null', () => {
      const sub = makeSubscription({ status: 'active', trial_start: null });
      const events = subscriptionToEvents(sub);
      expect(events.find((e) => e.name === 'trial_started')).toBeUndefined();
    });

    it('does NOT emit subscription_cancelled when canceled_at is null', () => {
      const sub = makeSubscription({ status: 'active', canceled_at: null });
      const events = subscriptionToEvents(sub);
      expect(events.find((e) => e.name === 'subscription_cancelled')).toBeUndefined();
    });
  });

  describe('trialing subscription', () => {
    it('emits trial_started at trial_start', () => {
      const sub = makeSubscription({
        status: 'trialing',
        trial_start: BASE,
        trial_end: BASE + 14 * DAY,
      });
      const events = subscriptionToEvents(sub);
      const trial = events.find((e) => e.name === 'trial_started');
      expect(trial).toBeDefined();
      expect(trial!.occurredAtUnix).toBe(BASE);
    });

    // CRITICAL: the live trial_expiring rule (trial-urgency.rule.ts) reads
    // `properties.trialDays` (an integer) and derives trial_ends_at =
    // occurredAt + trialDays. It DROPS the event when trialDays is not a
    // number. These tests assert the property the rule actually reads.
    it('emits trialDays = integer days from trial_start to trial_end (14-day trial → 14)', () => {
      const sub = makeSubscription({
        status: 'trialing',
        trial_start: BASE,
        trial_end: BASE + 14 * DAY,
      });
      const events = subscriptionToEvents(sub);
      const trial = events.find((e) => e.name === 'trial_started')!;
      expect(trial.properties.trialDays).toBe(14);
      expect(typeof trial.properties.trialDays).toBe('number');
    });

    it('computes trialDays correctly for a 7-day trial', () => {
      const sub = makeSubscription({
        status: 'trialing',
        trial_start: BASE,
        trial_end: BASE + 7 * DAY,
      });
      const trial = subscriptionToEvents(sub).find((e) => e.name === 'trial_started')!;
      expect(trial.properties.trialDays).toBe(7);
    });

    it('rounds trialDays to the nearest integer for sub-day remainders', () => {
      const sub = makeSubscription({
        status: 'trialing',
        trial_start: BASE,
        // 30 days + 10 hours → rounds to 30
        trial_end: BASE + 30 * DAY + 10 * 3600,
      });
      const trial = subscriptionToEvents(sub).find((e) => e.name === 'trial_started')!;
      expect(trial.properties.trialDays).toBe(30);
    });

    it('keeps trial_end_date alongside trialDays as a harmless extra', () => {
      const sub = makeSubscription({
        status: 'trialing',
        trial_start: BASE,
        trial_end: BASE + 14 * DAY,
      });
      const trial = subscriptionToEvents(sub).find((e) => e.name === 'trial_started')!;
      expect(trial.properties).toMatchObject({
        trialDays: 14,
        trial_end_date: BASE + 14 * DAY,
      });
    });

    it('omits the trial_started event entirely when trial_end is null (cannot compute trialDays)', () => {
      const sub = makeSubscription({
        status: 'trialing',
        trial_start: BASE,
        trial_end: null,
      });
      const events = subscriptionToEvents(sub);
      expect(events.find((e) => e.name === 'trial_started')).toBeUndefined();
    });

    it('omits the trial_started event when trial_start is null even if status is trialing', () => {
      const sub = makeSubscription({
        status: 'trialing',
        trial_start: null,
        trial_end: BASE + 14 * DAY,
        start_date: BASE + 2 * DAY,
      });
      const events = subscriptionToEvents(sub);
      expect(events.find((e) => e.name === 'trial_started')).toBeUndefined();
    });

    it('never emits a NaN trialDays', () => {
      const sub = makeSubscription({
        status: 'trialing',
        trial_start: null,
        trial_end: null,
      });
      const events = subscriptionToEvents(sub);
      for (const ev of events) {
        expect(Number.isNaN(ev.properties.trialDays as number)).toBe(false);
      }
    });

    it('does NOT emit subscription_changed for a purely trialing sub', () => {
      const sub = makeSubscription({
        status: 'trialing',
        trial_start: BASE,
        trial_end: BASE + 14 * DAY,
      });
      const events = subscriptionToEvents(sub);
      expect(events.find((e) => e.name === 'subscription_changed')).toBeUndefined();
    });
  });

  describe('subscription that has past trial data (trial_start set, now active)', () => {
    it('emits BOTH trial_started AND subscription_changed', () => {
      const sub = makeSubscription({
        status: 'active',
        trial_start: BASE,
        trial_end: BASE + 14 * DAY,
        current_period_start: BASE + 14 * DAY,
      });
      const events = subscriptionToEvents(sub);
      const names = events.map((e) => e.name);
      expect(names).toContain('trial_started');
      expect(names).toContain('subscription_changed');
    });
  });

  describe('canceled subscription', () => {
    it('emits subscription_cancelled at canceled_at', () => {
      const sub = makeSubscription({
        status: 'canceled',
        canceled_at: BASE + 60 * DAY,
        current_period_start: BASE + 30 * DAY,
      });
      const events = subscriptionToEvents(sub);
      const cancelled = events.find((e) => e.name === 'subscription_cancelled');
      expect(cancelled).toBeDefined();
      expect(cancelled!.occurredAtUnix).toBe(BASE + 60 * DAY);
    });

    it('includes plan in subscription_cancelled properties', () => {
      const price = makePrice({ nickname: 'Pro Annual' });
      const sub = makeSubscription({
        status: 'canceled',
        canceled_at: BASE + 60 * DAY,
        items: apiList([makeSubItem(price)]),
      });
      const events = subscriptionToEvents(sub);
      const cancelled = events.find((e) => e.name === 'subscription_cancelled')!;
      expect(cancelled.properties).toMatchObject({ plan: 'Pro Annual' });
    });

    it('emits subscription_changed AND subscription_cancelled for a canceled active sub', () => {
      const sub = makeSubscription({
        status: 'canceled',
        canceled_at: BASE + 60 * DAY,
        current_period_start: BASE + 30 * DAY,
      });
      const events = subscriptionToEvents(sub);
      const names = events.map((e) => e.name);
      expect(names).toContain('subscription_changed');
      expect(names).toContain('subscription_cancelled');
    });

    it('includes cancellation reason when cancellation_details.reason is present', () => {
      const sub = makeSubscription({
        status: 'canceled',
        canceled_at: BASE + 60 * DAY,
        cancellation_details: { comment: null, feedback: null, reason: 'cancellation_requested' },
      });
      const events = subscriptionToEvents(sub);
      const cancelled = events.find((e) => e.name === 'subscription_cancelled')!;
      expect(cancelled.properties).toMatchObject({ reason: 'cancellation_requested' });
    });

    it('omits reason when cancellation_details has no reason', () => {
      const sub = makeSubscription({
        status: 'canceled',
        canceled_at: BASE + 60 * DAY,
        cancellation_details: { comment: null, feedback: null, reason: null },
      });
      const events = subscriptionToEvents(sub);
      const cancelled = events.find((e) => e.name === 'subscription_cancelled')!;
      expect(Object.prototype.hasOwnProperty.call(cancelled.properties, 'reason')).toBe(false);
    });
  });

  describe('past_due subscription', () => {
    it('emits subscription_changed for past_due status', () => {
      const sub = makeSubscription({ status: 'past_due' });
      const events = subscriptionToEvents(sub);
      expect(events.find((e) => e.name === 'subscription_changed')).toBeDefined();
    });
  });

  describe('plan resolution', () => {
    it('uses price.nickname when available', () => {
      const price = makePrice({ nickname: 'Pro Monthly' });
      const sub = makeSubscription({ items: apiList([makeSubItem(price)]) });
      const events = subscriptionToEvents(sub);
      const changed = events.find((e) => e.name === 'subscription_changed')!;
      expect(changed.properties.plan).toBe('Pro Monthly');
    });

    it('falls back to price.id when nickname is null and product is not expanded', () => {
      const price = makePrice({ nickname: null, product: 'prod_OPAQUE', id: 'price_fallback' });
      const sub = makeSubscription({ items: apiList([makeSubItem(price)]) });
      const events = subscriptionToEvents(sub);
      const changed = events.find((e) => e.name === 'subscription_changed')!;
      expect(changed.properties.plan).toBe('price_fallback');
    });

    it('uses product.name when nickname is null and product is expanded', () => {
      const expandedProduct = {
        id: 'prod_001',
        object: 'product',
        name: 'Pro Plan',
        active: true,
        description: null,
        livemode: false,
        metadata: {},
      } as unknown as Stripe.Product;
      const price = makePrice({ nickname: null, product: expandedProduct });
      const sub = makeSubscription({ items: apiList([makeSubItem(price)]) });
      const events = subscriptionToEvents(sub);
      const changed = events.find((e) => e.name === 'subscription_changed')!;
      expect(changed.properties.plan).toBe('Pro Plan');
    });

    it('falls back to "unknown" when items list is empty', () => {
      const sub = makeSubscription({ items: apiList([]) });
      const events = subscriptionToEvents(sub);
      const changed = events.find((e) => e.name === 'subscription_changed');
      if (changed) {
        expect(changed.properties.plan).toBe('unknown');
      }
    });
  });

  describe('MRR computation', () => {
    it('passes monthly amount through unchanged', () => {
      const price = makePrice({
        unit_amount: 4900,
        recurring: {
          interval: 'month',
          interval_count: 1,
          trial_period_days: null,
          usage_type: 'licensed',
          aggregate_usage: null,
          meter: null,
        },
      });
      const sub = makeSubscription({ items: apiList([makeSubItem(price)]) });
      const events = subscriptionToEvents(sub);
      const changed = events.find((e) => e.name === 'subscription_changed')!;
      expect(changed.properties.mrr).toBe(4900);
    });

    it('normalises annual price to monthly MRR', () => {
      const price = makePrice({
        unit_amount: 48000, // $480/year → $40/month
        recurring: {
          interval: 'year',
          interval_count: 1,
          trial_period_days: null,
          usage_type: 'licensed',
          aggregate_usage: null,
          meter: null,
        },
      });
      const sub = makeSubscription({ items: apiList([makeSubItem(price)]) });
      const events = subscriptionToEvents(sub);
      const changed = events.find((e) => e.name === 'subscription_changed')!;
      expect(changed.properties.mrr).toBe(4000); // 48000/12
    });

    it('normalises a quarterly price (month interval, count 3) to monthly MRR', () => {
      const price = makePrice({
        unit_amount: 9000, // $90 every 3 months → $30/month
        recurring: {
          interval: 'month',
          interval_count: 3,
          trial_period_days: null,
          usage_type: 'licensed',
          aggregate_usage: null,
          meter: null,
        },
      });
      const sub = makeSubscription({ items: apiList([makeSubItem(price)]) });
      const events = subscriptionToEvents(sub);
      const changed = events.find((e) => e.name === 'subscription_changed')!;
      expect(changed.properties.mrr).toBe(3000); // 9000/3
    });

    it('returns 0 when unit_amount is null', () => {
      const price = makePrice({ unit_amount: null });
      const sub = makeSubscription({ items: apiList([makeSubItem(price)]) });
      const events = subscriptionToEvents(sub);
      const changed = events.find((e) => e.name === 'subscription_changed')!;
      expect(changed.properties.mrr).toBe(0);
    });

    it('returns 0 when subscription has no items', () => {
      const sub = makeSubscription({ items: apiList([]) });
      const events = subscriptionToEvents(sub);
      const changed = events.find((e) => e.name === 'subscription_changed');
      if (changed) {
        expect(changed.properties.mrr).toBe(0);
      }
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// invoiceToEvents
// ─────────────────────────────────────────────────────────────────────────────

describe('invoiceToEvents', () => {
  it('emits payment_failed for an open invoice with at least one attempt', () => {
    const inv = makeInvoice({ status: 'open', attempt_count: 1 });
    const events = invoiceToEvents(inv);
    expect(events).toHaveLength(1);
    expect(events[0].name).toBe('payment_failed');
  });

  it('emits payment_failed for an uncollectible invoice regardless of attempt_count', () => {
    const inv = makeInvoice({ status: 'uncollectible', attempt_count: 0 });
    const events = invoiceToEvents(inv);
    expect(events).toHaveLength(1);
    expect(events[0].name).toBe('payment_failed');
  });

  it('does NOT emit for a paid invoice', () => {
    const inv = makeInvoice({ status: 'paid', attempt_count: 1 });
    expect(invoiceToEvents(inv)).toHaveLength(0);
  });

  it('does NOT emit for a draft invoice', () => {
    const inv = makeInvoice({ status: 'draft', attempt_count: 0 });
    expect(invoiceToEvents(inv)).toHaveLength(0);
  });

  it('does NOT emit for a void invoice even with attempts', () => {
    const inv = makeInvoice({ status: 'void', attempt_count: 3 });
    expect(invoiceToEvents(inv)).toHaveLength(0);
  });

  it('does NOT emit for an open invoice with zero attempts', () => {
    const inv = makeInvoice({ status: 'open', attempt_count: 0 });
    expect(invoiceToEvents(inv)).toHaveLength(0);
  });

  it('uses status_transitions.finalized_at as occurredAt when available', () => {
    const inv = makeInvoice({
      status: 'open',
      attempt_count: 2,
      status_transitions: {
        finalized_at: BASE + 6 * DAY,
        marked_uncollectible_at: null,
        paid_at: null,
        voided_at: null,
      },
    });
    const events = invoiceToEvents(inv);
    expect(events[0].occurredAtUnix).toBe(BASE + 6 * DAY);
  });

  it('falls back to invoice.created when finalized_at is null', () => {
    const inv = makeInvoice({
      status: 'open',
      attempt_count: 1,
      created: BASE + 5 * DAY,
      status_transitions: {
        finalized_at: null,
        marked_uncollectible_at: null,
        paid_at: null,
        voided_at: null,
      },
    });
    const events = invoiceToEvents(inv);
    expect(events[0].occurredAtUnix).toBe(BASE + 5 * DAY);
  });

  it('includes invoice_id and amount in properties', () => {
    const inv = makeInvoice({ id: 'in_xyz', amount_due: 9900, status: 'open', attempt_count: 1 });
    const events = invoiceToEvents(inv);
    expect(events[0].properties).toMatchObject({ invoice_id: 'in_xyz', amount: 9900 });
  });

  it('defaults amount to 0 when amount_due is null', () => {
    const inv = makeInvoice({
      status: 'open',
      attempt_count: 1,
      amount_due: undefined as unknown as number,
    });
    const events = invoiceToEvents(inv);
    expect(events[0].properties.amount).toBe(0);
  });

  it('includes reason from last_finalization_error when present', () => {
    const inv = makeInvoice({
      status: 'open',
      attempt_count: 1,
      last_finalization_error: {
        code: 'card_declined',
        message: 'Your card was declined.',
        type: 'card_error',
        decline_code: 'insufficient_funds',
      } as unknown as Stripe.Invoice.LastFinalizationError,
    });
    const events = invoiceToEvents(inv);
    expect(events[0].properties.reason).toBe('Your card was declined.');
  });

  it('omits reason when last_finalization_error is null', () => {
    const inv = makeInvoice({ status: 'open', attempt_count: 1, last_finalization_error: null });
    expect(Object.prototype.hasOwnProperty.call(invoiceToEvents(inv)[0].properties, 'reason')).toBe(
      false,
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// customerToCanonicalEvents — assembly + ordering
// ─────────────────────────────────────────────────────────────────────────────

describe('customerToCanonicalEvents', () => {
  it('returns only signup event for a customer with no subscriptions or invoices', () => {
    const customer = makeCustomer({ created: BASE });
    const events = customerToCanonicalEvents(customer, [], []);
    expect(events).toHaveLength(1);
    expect(events[0].name).toBe('user_signed_up');
  });

  it('returns events sorted ascending by occurredAtUnix', () => {
    const customer = makeCustomer({ created: BASE });
    const sub = makeSubscription({
      status: 'active',
      trial_start: BASE + 1 * DAY, // trial_started
      trial_end: BASE + 14 * DAY,
      current_period_start: BASE + 14 * DAY, // subscription_changed (after trial)
    });
    const invoice = makeInvoice({
      status: 'open',
      attempt_count: 1,
      created: BASE + 20 * DAY,
      status_transitions: {
        finalized_at: BASE + 21 * DAY, // payment_failed (after subscription_changed)
        marked_uncollectible_at: null,
        paid_at: null,
        voided_at: null,
      },
    });

    const events = customerToCanonicalEvents(customer, [sub], [invoice]);
    const times = events.map((e) => e.occurredAtUnix);
    const sorted = [...times].sort((a, b) => a - b);
    expect(times).toEqual(sorted);
  });

  it('interleaves events from subscriptions and invoices correctly', () => {
    const customer = makeCustomer({ created: BASE });
    const sub = makeSubscription({
      status: 'canceled',
      canceled_at: BASE + 60 * DAY,
      current_period_start: BASE + 30 * DAY,
    });
    const invoice = makeInvoice({
      status: 'open',
      attempt_count: 1,
      status_transitions: {
        finalized_at: BASE + 45 * DAY, // between subscription_changed and cancellation
        marked_uncollectible_at: null,
        paid_at: null,
        voided_at: null,
      },
    });

    const events = customerToCanonicalEvents(customer, [sub], [invoice]);
    const names = events.map((e) => e.name);
    expect(names).toEqual([
      'user_signed_up', // BASE
      'subscription_changed', // BASE + 30 days
      'payment_failed', // BASE + 45 days
      'subscription_cancelled', // BASE + 60 days
    ]);
  });

  it('clamps signup in the assembly helper when windowStartUnix is provided', () => {
    const windowStart = BASE + 10 * DAY;
    const customer = makeCustomer({ created: BASE }); // older than window
    const events = customerToCanonicalEvents(customer, [], [], { windowStartUnix: windowStart });
    const signup = events.find((e) => e.name === 'user_signed_up')!;
    expect(signup.occurredAtUnix).toBe(windowStart);
  });

  it('aggregates events from multiple subscriptions', () => {
    const customer = makeCustomer({ created: BASE });
    const sub1 = makeSubscription({
      id: 'sub_001',
      status: 'canceled',
      canceled_at: BASE + 30 * DAY,
      current_period_start: BASE + 5 * DAY,
    });
    const sub2 = makeSubscription({
      id: 'sub_002',
      status: 'active',
      current_period_start: BASE + 60 * DAY,
    });
    const events = customerToCanonicalEvents(customer, [sub1, sub2], []);
    const names = events.map((e) => e.name);
    // sub1: subscription_changed + subscription_cancelled; sub2: subscription_changed
    expect(names.filter((n) => n === 'subscription_changed')).toHaveLength(2);
    expect(names.filter((n) => n === 'subscription_cancelled')).toHaveLength(1);
  });

  describe('full lifecycle fixture', () => {
    /**
     * Scenario: customer signed up 90 days ago, had a 14-day trial, converted
     * to active, received a failed invoice, and eventually cancelled.
     * Total expected events (without window clamping):
     *   1. user_signed_up       @ BASE
     *   2. trial_started        @ BASE  (same as signup — trial began at account creation)
     *   3. subscription_changed @ BASE + 14d  (trial end / conversion)
     *   4. payment_failed       @ BASE + 45d
     *   5. subscription_cancelled @ BASE + 60d
     */
    it('produces all five lifecycle event types in chronological order', () => {
      const customer = makeCustomer({ created: BASE });
      const sub = makeSubscription({
        status: 'canceled',
        trial_start: BASE,
        trial_end: BASE + 14 * DAY,
        current_period_start: BASE + 14 * DAY,
        canceled_at: BASE + 60 * DAY,
      });
      const invoice = makeInvoice({
        status: 'open',
        attempt_count: 2,
        status_transitions: {
          finalized_at: BASE + 45 * DAY,
          marked_uncollectible_at: null,
          paid_at: null,
          voided_at: null,
        },
      });

      const events = customerToCanonicalEvents(customer, [sub], [invoice]);
      const names = events.map((e) => e.name);

      expect(names).toContain('user_signed_up');
      expect(names).toContain('trial_started');
      expect(names).toContain('subscription_changed');
      expect(names).toContain('payment_failed');
      expect(names).toContain('subscription_cancelled');

      // Ordering
      const times = events.map((e) => e.occurredAtUnix);
      expect(times).toEqual([...times].sort((a, b) => a - b));
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Type contract: CanonicalEventInput
// ─────────────────────────────────────────────────────────────────────────────

describe('CanonicalEventInput type contract', () => {
  it('all events from customerToCanonicalEvents have name, occurredAtUnix, properties', () => {
    const customer = makeCustomer();
    const sub = makeSubscription({ status: 'active' });
    const inv = makeInvoice({ status: 'open', attempt_count: 1 });
    const events = customerToCanonicalEvents(customer, [sub], [inv]);

    for (const event of events) {
      expect(typeof event.name).toBe('string');
      expect(typeof event.occurredAtUnix).toBe('number');
      expect(typeof event.properties).toBe('object');
      expect(event.properties).not.toBeNull();
    }
  });

  it('event names are a subset of STANDARD_EVENT_NAMES', () => {
    const validNames = new Set<string>(STANDARD_EVENT_NAMES);
    const customer = makeCustomer();
    const sub = makeSubscription({
      status: 'canceled',
      trial_start: BASE,
      trial_end: BASE + 14 * DAY,
      canceled_at: BASE + 30 * DAY,
      current_period_start: BASE + 14 * DAY,
    });
    const inv = makeInvoice({ status: 'open', attempt_count: 1 });
    const events = customerToCanonicalEvents(customer, [sub], [inv]);

    for (const event of events) {
      expect(validNames.has(event.name)).toBe(true);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// dedupeCustomersByEmail
// ─────────────────────────────────────────────────────────────────────────────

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
