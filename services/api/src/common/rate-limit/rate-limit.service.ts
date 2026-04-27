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

  async consume(projectId: string): Promise<RateLimitResult> {
    const minuteEpoch = Math.floor(Date.now() / 60000);
    const key = `ratelimit:project:${projectId}:minute:${minuteEpoch}`;
    const count = await this.redis.incr(key);
    if (count === 1) {
      await this.redis.expire(key, RATE_LIMIT_WINDOW_TTL_SECONDS);
    }
    const allowed = count <= RATE_LIMIT_PER_MINUTE;
    const remaining = Math.max(0, RATE_LIMIT_PER_MINUTE - count);
    const resetAt = (minuteEpoch + 1) * 60000;
    return { allowed, count, remaining, resetAt };
  }
}
