-- CreateTable
CREATE TABLE "demo_leads" (
    "id" UUID NOT NULL,
    "email" CITEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "utm" JSONB,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "demo_leads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "demo_runs" (
    "id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "trigger_rule" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body_text" TEXT NOT NULL,
    "open_rate_pct" INTEGER NOT NULL,
    "cta_rate_pct" DOUBLE PRECISION NOT NULL,
    "reasoning" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "demo_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "demo_leads_created_at_idx" ON "demo_leads"("created_at");

-- CreateIndex
CREATE INDEX "demo_leads_domain_idx" ON "demo_leads"("domain");

-- CreateIndex
CREATE INDEX "demo_runs_lead_id_idx" ON "demo_runs"("lead_id");

-- AddForeignKey
ALTER TABLE "demo_runs" ADD CONSTRAINT "demo_runs_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "demo_leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;
