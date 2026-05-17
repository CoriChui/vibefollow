-- Outbound webhook emission: schema for customer-configured endpoints + per-delivery state.
--
-- Plain product spec (matches packages/sdk/src/webhooks.ts on the verification side):
--   • Customer registers a URL + subscribed event types via the dashboard.
--   • At creation we generate a signing secret, show it to the customer once,
--     and store it AES-256-GCM-encrypted (same scheme used for SMTP credentials).
--   • The BullMQ emission worker decrypts the secret per outgoing delivery,
--     computes HMAC-SHA256 of `<unix_seconds>.<rawBody>`, and ships it in
--     the `X-Vibefollow-Signature: t=...,v1=...` header.
--   • Deliveries land here with `status='pending'` and get picked up by the
--     worker. Retry policy: 1m → 5m → 30m → 2h → 12h → 24h (6 attempts).
--     After the 6th failure the row stays as `failed` for audit; the customer
--     can manually re-deliver via the dashboard.

-- CreateEnum
CREATE TYPE "WebhookEndpointStatus" AS ENUM ('active', 'disabled');

-- CreateEnum
CREATE TYPE "WebhookDeliveryStatus" AS ENUM ('pending', 'in_flight', 'delivered', 'failed');

-- CreateTable
CREATE TABLE "webhook_endpoints" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID NOT NULL,
    "url" TEXT NOT NULL,
    "signing_secret" BYTEA NOT NULL,
    "events" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "WebhookEndpointStatus" NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "disabled_at" TIMESTAMPTZ,

    CONSTRAINT "webhook_endpoints_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_event_deliveries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "endpoint_id" UUID NOT NULL,
    "event_type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "WebhookDeliveryStatus" NOT NULL DEFAULT 'pending',
    "response_status" INTEGER,
    "response_body" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_retry_at" TIMESTAMPTZ,
    "delivered_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "webhook_event_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "webhook_endpoints_project_id_status_idx" ON "webhook_endpoints"("project_id", "status");

-- CreateIndex
CREATE INDEX "webhook_event_deliveries_status_next_retry_at_idx" ON "webhook_event_deliveries"("status", "next_retry_at");

-- CreateIndex
CREATE INDEX "webhook_event_deliveries_endpoint_id_created_at_idx" ON "webhook_event_deliveries"("endpoint_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "webhook_endpoints" ADD CONSTRAINT "webhook_endpoints_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_event_deliveries" ADD CONSTRAINT "webhook_event_deliveries_endpoint_id_fkey" FOREIGN KEY ("endpoint_id") REFERENCES "webhook_endpoints"("id") ON DELETE CASCADE ON UPDATE CASCADE;
