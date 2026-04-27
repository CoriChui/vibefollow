import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { QueueName } from '../../queues/queue-names.js';
import { AT_RISK_CRON_SCHEDULE } from './lifecycle.constants.js';

@Injectable()
export class LifecycleScheduler implements OnModuleInit {
  private readonly logger = new Logger(LifecycleScheduler.name);

  constructor(@InjectQueue(QueueName.Lifecycle) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    // Idempotent registration via a stable jobId — calling twice doesn't double-register.
    await this.queue.add(
      'at-risk-sweep',
      {},
      {
        repeat: { pattern: AT_RISK_CRON_SCHEDULE, tz: 'UTC' },
        jobId: 'at-risk-sweep',
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    );
    this.logger.log({ schedule: AT_RISK_CRON_SCHEDULE, tz: 'UTC' }, 'at-risk sweeper scheduled');
  }
}
