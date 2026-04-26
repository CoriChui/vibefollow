import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { QueueName } from './queue-names.js';

export interface QueuePingResult {
  name: string;
  ready: boolean;
  lag_ms?: number;
}

@Injectable()
export class QueuesHealth {
  constructor(
    @InjectQueue(QueueName.Ingest) private readonly ingestQueue: Queue,
    @InjectQueue(QueueName.TriggerRules) private readonly triggerRulesQueue: Queue,
    @InjectQueue(QueueName.DraftsDeadline) private readonly draftsDeadlineQueue: Queue,
  ) {}

  async ping(): Promise<QueuePingResult[]> {
    const queues: Array<{ name: QueueName; queue: Queue }> = [
      { name: QueueName.Ingest, queue: this.ingestQueue },
      { name: QueueName.TriggerRules, queue: this.triggerRulesQueue },
      { name: QueueName.DraftsDeadline, queue: this.draftsDeadlineQueue },
    ];

    return Promise.all(
      queues.map(async ({ name, queue }) => {
        try {
          const client = await (queue.client as Promise<{ ping: () => Promise<string> }>);
          const start = Date.now();
          await client.ping();
          return { name, ready: true, lag_ms: Date.now() - start };
        } catch {
          return { name, ready: false };
        }
      }),
    );
  }
}
