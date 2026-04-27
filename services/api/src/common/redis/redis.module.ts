import { Global, Inject, Injectable, Module, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import IORedis from 'ioredis';
import type { Env } from '@ai-revenue-manager/shared';
import { REDIS_CLIENT } from './redis.tokens.js';
import { parseRedisUrl } from './parse-redis-url.js';

@Injectable()
class RedisClientProvider implements OnModuleDestroy {
  constructor(@Inject(REDIS_CLIENT) private readonly client: IORedis) {}

  async onModuleDestroy(): Promise<void> {
    await this.client.quit();
  }
}

@Global()
@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      useFactory: (cfg: ConfigService<Env, true>): IORedis => {
        return new IORedis(parseRedisUrl(cfg.get('REDIS_URL', { infer: true })));
      },
      inject: [ConfigService],
    },
    RedisClientProvider,
  ],
  exports: [REDIS_CLIENT],
})
export class RedisModule {}
