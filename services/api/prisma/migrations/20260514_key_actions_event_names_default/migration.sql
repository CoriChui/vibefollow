-- Add SQL DEFAULT '{}' to key_actions.event_names so Prisma's @default([])
-- translates to a real column default. Without this, inserts that omit
-- eventNames hit NOT NULL constraint violation.
ALTER TABLE "key_actions" ALTER COLUMN "event_names" SET DEFAULT '{}';
