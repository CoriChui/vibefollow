-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "lifecycle_stage" ADD VALUE 'trial';
ALTER TYPE "lifecycle_stage" ADD VALUE 'past_due';
ALTER TYPE "lifecycle_stage" ADD VALUE 'cancelled';

-- AlterTable
ALTER TABLE "tracked_users" ADD COLUMN     "plan_changed_at" TIMESTAMPTZ,
ADD COLUMN     "plan_interval" TEXT,
ADD COLUMN     "plan_mrr" INTEGER,
ADD COLUMN     "plan_name" TEXT;
