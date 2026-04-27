import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS_CLIENT } from '../redis/redis.tokens.js';

export const IDEMPOTENCY_TTL_SECONDS = 300;

@Injectable()
export class IdempotencyService {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async tryClaim(projectId: string, dedupeHash: string): Promise<boolean> {
    const key = `idempotency:project:${projectId}:${dedupeHash}`;
    const result = await this.redis.set(key, '1', 'EX', IDEMPOTENCY_TTL_SECONDS, 'NX');
    return result === 'OK';
  }
}
