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

  it('ALL_QUEUES contains exactly three entries', () => {
    expect(ALL_QUEUES).toHaveLength(3);
  });

  it('ALL_QUEUES contains all three queue name values', () => {
    expect(ALL_QUEUES).toContain(QueueName.Ingest);
    expect(ALL_QUEUES).toContain(QueueName.TriggerRules);
    expect(ALL_QUEUES).toContain(QueueName.DraftsDeadline);
  });
});
