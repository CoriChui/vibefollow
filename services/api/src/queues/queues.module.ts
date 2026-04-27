import { Global, Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule, ConfigService } from '@nestjs/config';
import type { Env } from '@ai-revenue-manager/shared';
import { QueueName, ALL_QUEUES } from './queue-names.js';
import { QueuesHealth } from './queues.health.js';
import { parseRedisUrl } from '../common/redis/parse-redis-url.js';

@Global()
@Module({
  imports: [
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (cfg: ConfigService<Env, true>) => ({
        connection: parseRedisUrl(cfg.get('REDIS_URL', { infer: true })),
      }),
    }),
    ...ALL_QUEUES.map((name) => BullModule.registerQueue({ name })),
  ],
  providers: [QueuesHealth],
  exports: [BullModule, QueuesHealth],
})
export class QueuesModule {}

export { QueueName };
