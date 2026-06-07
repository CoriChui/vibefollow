-- OnboardingImport — async auto-import status row polled by the onboarding reveal.
CREATE TABLE "onboarding_imports" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "project_id" UUID NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'queued',
  "homepage_url" TEXT NOT NULL,
  "error_message" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL,
  CONSTRAINT "onboarding_imports_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "onboarding_imports_project_id_key"
  ON "onboarding_imports" ("project_id");
ALTER TABLE "onboarding_imports"
  ADD CONSTRAINT "onboarding_imports_project_id_fkey"
  FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
