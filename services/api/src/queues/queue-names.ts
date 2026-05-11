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
}

export const ALL_QUEUES = Object.values(QueueName);
