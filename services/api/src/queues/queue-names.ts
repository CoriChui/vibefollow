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
}

export const ALL_QUEUES = Object.values(QueueName);
