/**
 * DemoBudgetService — enforces a daily LLM spend cap for the public demo.
 *
 * Backing store: Redis (shared with the rest of the app via REDIS_CLIENT token).
 * Key: `demo:daily_spend:<YYYY-MM-DD>` (UTC date). TTL: 26 hours (covers the
 * full UTC day plus a two-hour buffer for stragglers).
 * Each call to `assertWithinDailyCap()` atomically increments the counter by
 * DEMO_RUN_COST_USD before the cap check so the check + increment are always
 * consistent even under concurrent requests.
 */

import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Redis } from 'ioredis';
import type { Env } from '@ai-revenue-manager/shared';
import { REDIS_CLIENT } from '../../common/redis/redis.tokens.js';

/** Approximate cost per demo run in USD (Haiku pricing, ~1k tokens total). */
export const DEMO_RUN_COST_USD = 0.01;

/** Redis key TTL in seconds: 26 hours. */
const KEY_TTL_SECONDS = 26 * 60 * 60;

/** Number of decimal places stored in Redis (integer cents × 100 = 4 d.p.). */
const SCALE = 10_000;

function utcDateString(): string {
  return new Date().toISOString().slice(0, 10); // YYYY-MM-DD
}

@Injectable()
export class DemoBudgetService {
  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /**
   * Atomically increments the day's spend counter and throws 429 when the
   * cap would be exceeded.  Must be called before starting LLM generation.
   */
  async assertWithinDailyCap(): Promise<void> {
    const cap = this.config.get('DEMO_DAILY_LLM_CAP_USD', { infer: true });
    const key = `demo:daily_spend:${utcDateString()}`;

    // Increment by the scaled integer first (atomic increment, no race).
    const increment = Math.round(DEMO_RUN_COST_USD * SCALE);
    const newCount = await this.redis.incrby(key, increment);

    // Set TTL on first write.
    if (newCount === increment) {
      await this.redis.expire(key, KEY_TTL_SECONDS);
    }

    const totalUsd = newCount / SCALE;
    if (totalUsd > cap) {
      throw new HttpException(
        {
          errors: [
            {
              code: 'demo_over_capacity',
              message: 'Demo is at capacity, please try again later.',
            },
          ],
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }
}
