-- OnboardingStarterEmail — showcase starter emails for the onboarding reveal.
CREATE TABLE "onboarding_starter_emails" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "project_id" UUID NOT NULL,
  "moment" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "subject_samples" JSONB NOT NULL DEFAULT '[]',
  "html" TEXT NOT NULL DEFAULT '',
  "text" TEXT NOT NULL DEFAULT '',
  "is_fallback" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL,
  CONSTRAINT "onboarding_starter_emails_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "onboarding_starter_emails_project_moment_key"
  ON "onboarding_starter_emails" ("project_id", "moment");
CREATE INDEX "onboarding_starter_emails_project_idx"
  ON "onboarding_starter_emails" ("project_id");
ALTER TABLE "onboarding_starter_emails"
  ADD CONSTRAINT "onboarding_starter_emails_project_id_fkey"
  FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
