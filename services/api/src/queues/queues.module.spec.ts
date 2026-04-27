import { QueueName, ALL_QUEUES } from './queue-names.js';

describe('QueueName enum', () => {
  it('Ingest resolves to the string "ingest"', () => {
    expect(QueueName.Ingest).toBe('ingest');
  });

  it('TriggerRules resolves to the string "trigger-rules"', () => {
    expect(QueueName.TriggerRules).toBe('trigger-rules');
  });

  it('DraftsDeadline resolves to the string "drafts-deadline"', () => {
    expect(QueueName.DraftsDeadline).toBe('drafts-deadline');
  });

  it('Lifecycle resolves to the string "lifecycle"', () => {
    expect(QueueName.Lifecycle).toBe('lifecycle');
  });

  it('ALL_QUEUES contains exactly four entries', () => {
    expect(ALL_QUEUES).toHaveLength(4);
  });

  it('ALL_QUEUES contains all four queue name values', () => {
    expect(ALL_QUEUES).toContain(QueueName.Ingest);
    expect(ALL_QUEUES).toContain(QueueName.TriggerRules);
    expect(ALL_QUEUES).toContain(QueueName.DraftsDeadline);
    expect(ALL_QUEUES).toContain(QueueName.Lifecycle);
  });
});
