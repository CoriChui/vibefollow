import { Global, Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule, ConfigService } from '@nestjs/config';
import type { Env } from '@ai-revenue-manager/shared';
import { QueueName, ALL_QUEUES } from './queue-names.js';
import { QueuesHealth } from './queues.health.js';

function parseRedisUrl(url: string): {
  host: string;
  port: number;
  password?: string;
  db?: number;
} {
  const parsed = new URL(url);
  const result: { host: string; port: number; password?: string; db?: number } = {
    host: parsed.hostname,
    port: parsed.port ? parseInt(parsed.port, 10) : 6379,
  };
  if (parsed.password) {
    result.password = decodeURIComponent(parsed.password);
  }
  const db = parsed.pathname.replace(/^\//, '');
  if (db) {
    result.db = parseInt(db, 10);
  }
  return result;
}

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
