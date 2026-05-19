-- Phase 3b: BillingNotification table — idempotency log for usage-threshold emails.
-- One row per (founder, threshold, year_month); the UNIQUE prevents re-sending
-- the same alert within one calendar month. yearMonth keys the month-of-usage
-- bucket so the next month a founder hits the same threshold gets re-notified.

CREATE TABLE "billing_notifications" (
  "id"         UUID NOT NULL DEFAULT gen_random_uuid(),
  "founder_id" UUID NOT NULL,
  "threshold"  INTEGER NOT NULL,
  "year_month" VARCHAR(7) NOT NULL,
  "sent_at"    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "billing_notifications_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "billing_notifications_founder_id_threshold_year_month_key"
  ON "billing_notifications" ("founder_id", "threshold", "year_month");

CREATE INDEX "billing_notifications_sent_at_idx"
  ON "billing_notifications" ("sent_at");

ALTER TABLE "billing_notifications"
  ADD CONSTRAINT "billing_notifications_founder_id_fkey"
  FOREIGN KEY ("founder_id") REFERENCES "users"("id") ON UPDATE CASCADE ON DELETE CASCADE;
