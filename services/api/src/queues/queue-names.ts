export enum QueueName {
  Ingest = 'ingest',
  TriggerRules = 'trigger-rules',
  DraftsDeadline = 'drafts-deadline',
  Lifecycle = 'lifecycle',
  MonthlyUsage = 'monthly-usage',
}

export const ALL_QUEUES = Object.values(QueueName);
