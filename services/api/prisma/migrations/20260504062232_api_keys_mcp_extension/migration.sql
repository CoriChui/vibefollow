-- CreateEnum
CREATE TYPE "api_key_type" AS ENUM ('ingest', 'mcp');

-- AlterTable
ALTER TABLE "api_keys" ADD COLUMN     "key_type" "api_key_type" NOT NULL DEFAULT 'ingest',
ADD COLUMN     "last_used_at" TIMESTAMPTZ,
ADD COLUMN     "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateIndex
CREATE INDEX "api_keys_project_id_key_type_idx" ON "api_keys"("project_id", "key_type");

-- Backfill existing rows
UPDATE api_keys SET key_type = 'ingest' WHERE key_type IS NULL;
UPDATE api_keys SET scopes = ARRAY['ingest:write']::text[] WHERE scopes = '{}';
