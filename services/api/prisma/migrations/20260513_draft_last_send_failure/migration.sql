-- Surface provider-rejection reasons on the queue UI.
--
-- When SendOrchestrator's compensation path runs (Postmark inactive
-- recipient, auth failure, other 4xx), it now records a short machine
-- code + timestamp on the Draft. The frontend renders this inline on
-- the cluster recipient row so founders see WHY a draft is stuck rather
-- than watching a silent retry loop.
ALTER TABLE "drafts"
  ADD COLUMN "last_send_failure_code" TEXT,
  ADD COLUMN "last_send_failure_at" TIMESTAMPTZ;
