-- AI-narrated insights table. Populated hourly by the
-- InsightsNarrationJob; deterministic insights (DKIM, bouncing,
-- dead rules) continue to be computed on read by InsightsService.

CREATE TABLE "generated_insights" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID NOT NULL,
    "kind" VARCHAR(64) NOT NULL,
    "severity" VARCHAR(16) NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "body" VARCHAR(400) NOT NULL,
    "action_json" JSONB,
    "generated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ NOT NULL,
    CONSTRAINT "generated_insights_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "generated_insights_project_id_generated_at_idx"
    ON "generated_insights" ("project_id", "generated_at");

CREATE INDEX "generated_insights_expires_at_idx"
    ON "generated_insights" ("expires_at");

ALTER TABLE "generated_insights"
    ADD CONSTRAINT "generated_insights_project_id_fkey"
    FOREIGN KEY ("project_id") REFERENCES "projects" ("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
