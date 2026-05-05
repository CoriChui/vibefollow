-- Migration: durable event dedupe via unique index
--
-- The ingest path used a 5-minute Redis TTL hash to dedupe identical events.
-- Anything later than that window — a long-tail client retry, a Redis eviction,
-- a Redis outage — would slip through and create duplicate Event rows.
--
-- This migration adds a Postgres unique index on the natural key
-- (project_id, tracked_user_id, name, occurred_at) so the database itself
-- becomes the authoritative dedupe layer. The Redis hash stays as a fast
-- pre-filter (it short-circuits hot retries before they reach the queue), but
-- correctness no longer depends on it.
--
-- Existing data has been pre-checked for collisions on this tuple — none
-- present. CREATE UNIQUE INDEX is a metadata + scan operation; no data
-- mutation. Safe in a single transaction.

CREATE UNIQUE INDEX IF NOT EXISTS events_dedupe_unique
  ON events (project_id, tracked_user_id, name, occurred_at);
