-- AlterTable: per-project From-localpart customization + optional avatar bytes.
-- Default 'hello' preserves existing behavior. Avatar columns are nullable;
-- ReplyForwarderService + composer skip the avatar block when avatarData IS NULL.

ALTER TABLE "settings"
  ADD COLUMN "from_local_part" TEXT NOT NULL DEFAULT 'hello',
  ADD COLUMN "avatar_data" BYTEA,
  ADD COLUMN "avatar_mime_type" TEXT,
  ADD COLUMN "avatar_updated_at" TIMESTAMPTZ;
