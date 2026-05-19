-- Phase 2 (Stripe Checkout) — Subscription persistence.
--
-- Holds the Stripe subscription state per Project, synced from
-- customer.subscription.* webhooks. One subscription per project; UNIQUE
-- (project_id) enforces that — switching plans replaces the row.
--
-- Status mirrors Stripe's subscription.status enum but is stored as text
-- because Stripe occasionally adds values (e.g. `paused`); Prisma enums would
-- require a migration on every new status. Webhook handler maps unknown
-- statuses to 'unknown' rather than crashing.

CREATE TABLE "subscriptions" (
  "id"                       UUID NOT NULL DEFAULT gen_random_uuid(),
  "project_id"               UUID NOT NULL,
  "stripe_customer_id"       TEXT NOT NULL,
  "stripe_subscription_id"   TEXT NOT NULL,
  -- active | trialing | past_due | canceled | unpaid | incomplete | incomplete_expired | paused | unknown
  "status"                   TEXT NOT NULL,
  -- Renewal moment as reported by Stripe; null until first invoice.
  "current_period_end"       TIMESTAMPTZ,
  "cancel_at_period_end"     BOOLEAN NOT NULL DEFAULT false,
  "stripe_price_id"          TEXT NOT NULL,
  "created_at"               TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at"               TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "subscriptions_project_id_key" ON "subscriptions"("project_id");
CREATE UNIQUE INDEX "subscriptions_stripe_subscription_id_key" ON "subscriptions"("stripe_subscription_id");
CREATE INDEX "subscriptions_stripe_customer_id_idx" ON "subscriptions"("stripe_customer_id");

ALTER TABLE "subscriptions"
  ADD CONSTRAINT "subscriptions_project_id_fkey"
  FOREIGN KEY ("project_id") REFERENCES "projects"("id")
  ON UPDATE CASCADE ON DELETE CASCADE;

-- Webhook idempotency — Stripe retries events on 5xx, so we MUST dedupe by
-- event.id. Each successful handle records the event id here; the webhook
-- handler skips events whose id is already present.
CREATE TABLE "stripe_webhook_events" (
  "id"           TEXT NOT NULL,
  "type"         TEXT NOT NULL,
  "processed_at" TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT "stripe_webhook_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "stripe_webhook_events_processed_at_idx" ON "stripe_webhook_events"("processed_at");
