export enum QueueName {
  Ingest = 'ingest',
  TriggerRules = 'trigger-rules',
  DraftsDeadline = 'drafts-deadline',
  Lifecycle = 'lifecycle',
  MonthlyUsage = 'monthly-usage',
  BrandCapture = 'brand-capture',
  TemplatePregenerate = 'template-pregenerate',
  AudienceRecount = 'audience-recount',
  SequenceTick = 'sequence-tick',
  /** Phase-4b: nightly cleanup of expired cohort_drafts rows. */
  CohortCleanup = 'cohort-cleanup',
  /** Outbound webhook emission (Phase Dev2). Sends signed event payloads to customer URLs with retry. */
  WebhookEmission = 'webhook-emission',
  /** Phase 3b: daily 80/100/110% usage-threshold email cron. */
  UsageThreshold = 'usage-threshold',
  /** Phase 4: daily scan that drops subs in past_due for 7d+ to trial. */
  PastDueSweep = 'past-due-sweep',
  /** Hourly fan-out that refreshes AI-narrated insights per project. */
  InsightsNarration = 'insights-narration',
  /** CSV import worker — streams the uploaded blob and upserts users + events. */
  CsvImport = 'csv-import',
  /** Onboarding starter email generator — runs StarterEmailService.generateAll after first template pre-gen. */
  OnboardingStarterEmail = 'onboarding-starter-email',
  /** Onboarding auto-import — crawls the founder's site, extracts product facts, seeds KB. Runs OnboardingImportService.importCriticalPath + seedKnowledge off the HTTP path. */
  OnboardingImport = 'onboarding-import',
  /** Stripe backfill worker — paginates the founder's Stripe account and upserts customers + lifecycle events via IngestService. */
  StripeImport = 'stripe-import',
}

export const ALL_QUEUES = Object.values(QueueName);
