-- M2 of the chat-first onboarding feature. Adds the "first event ever
-- ingested" timestamp per project so the concierge state machine can
-- classify a project into pre_event / first_event_seen / active.
--
-- Backfill from the existing events table so projects that have been
-- around for a while don't get a stale pre_event banner.

ALTER TABLE "projects"
  ADD COLUMN "first_event_received_at" TIMESTAMPTZ NULL;

CREATE INDEX "projects_first_event_received_at_idx"
  ON "projects" ("first_event_received_at");

-- Events table tracks two timestamps: `occurred_at` (when the event
-- happened in the client's domain) and `received_at` (when our API
-- ingested it). The concierge cares about the latter — we celebrate
-- when the integration starts firing, not when the source event
-- happened.
UPDATE "projects" p
SET    "first_event_received_at" = sub.min_received
FROM (
  SELECT project_id, MIN(received_at) AS min_received
  FROM   events
  GROUP BY project_id
) sub
WHERE  p.id = sub.project_id;
