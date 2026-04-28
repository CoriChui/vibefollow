import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { QueueName } from '../../../queues/queue-names.js';
import { parseEnv } from '@ai-revenue-manager/shared';
import { TRIGGER_RULES_JOB_NAME } from './trigger-engine.constants.js';

@Injectable()
export class TriggerRulesScheduler implements OnModuleInit {
  private readonly logger = new Logger(TriggerRulesScheduler.name);
  private readonly cronSchedule: string;

  constructor(@InjectQueue(QueueName.TriggerRules) private readonly queue: Queue) {
    this.cronSchedule = parseEnv(process.env).AI_ENGINE_HOURLY_CRON;
  }

  async onModuleInit(): Promise<void> {
    await this.queue.add(
      TRIGGER_RULES_JOB_NAME,
      {},
      {
        repeat: { pattern: this.cronSchedule, tz: 'UTC' },
        jobId: TRIGGER_RULES_JOB_NAME,
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    );
    this.logger.log(
      { schedule: this.cronSchedule, tz: 'UTC' },
      'trigger-rules hourly job scheduled',
    );
  }
}
