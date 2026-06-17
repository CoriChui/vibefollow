import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS_CLIENT } from '../redis/redis.tokens.js';

export const RATE_LIMIT_PER_MINUTE = 1000;
export const RATE_LIMIT_WINDOW_TTL_SECONDS = 70;

export interface RateLimitResult {
  allowed: boolean;
  count: number;
  remaining: number;
  resetAt: number;
}

@Injectable()
export class RateLimitService {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async consume(key: string, limit: number = RATE_LIMIT_PER_MINUTE): Promise<RateLimitResult> {
    const minuteEpoch = Math.floor(Date.now() / 60000);
    const redisKey = `ratelimit:project:${key}:minute:${minuteEpoch}`;
    const count = await this.redis.incr(redisKey);
    if (count === 1) {
      await this.redis.expire(redisKey, RATE_LIMIT_WINDOW_TTL_SECONDS);
    }
    const allowed = count <= limit;
    const remaining = Math.max(0, limit - count);
    const resetAt = (minuteEpoch + 1) * 60000;
    return { allowed, count, remaining, resetAt };
  }
}
