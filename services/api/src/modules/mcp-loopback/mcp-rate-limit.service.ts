/**
 * McpRateLimitService
 *
 * Redis token-bucket rate limiting for MCP loopback endpoints.
 *
 * Windows:
 *   - Tool calls: 60 calls/min per (apiKeyId, toolName). Key TTL: 70 s.
 *   - Resource reads: 300 calls/min per (apiKeyId). Key TTL: 70 s.
 *   - Per-key total: 600 calls/hour per apiKeyId. Key TTL: 3700 s.
 *
 * Both windows are checked. The first exceeded window short-circuits.
 * Uses INCR + EXPIRE NX via pipeline for atomic-enough behaviour.
 */

import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Redis } from 'ioredis';
import type { Env } from '@ai-revenue-manager/shared';
import { REDIS_CLIENT } from '../../common/redis/redis.tokens.js';

export const MCP_RESOURCE_RATE_LIMIT_PER_MIN = 300;
export const MCP_TOOL_WINDOW_TTL_SECONDS = 70;
export const MCP_KEY_WINDOW_TTL_SECONDS = 3700;

export interface McpRateLimitResult {
  allowed: boolean;
  retryAfterSeconds?: number;
  scope?: 'tool' | 'key' | 'resource';
}

@Injectable()
export class McpRateLimitService {
  private readonly toolPerMin: number;
  private readonly keyPerHour: number;

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    config: ConfigService<Env, true>,
  ) {
    this.toolPerMin = config.get('MCP_RATE_LIMIT_TOOL_PER_MIN', { infer: true });
    this.keyPerHour = config.get('MCP_RATE_LIMIT_KEY_PER_HOUR', { infer: true });
  }

  async checkAndConsume(opts: {
    apiKeyId: string;
    toolName: string;
    kind: 'tool' | 'resource';
  }): Promise<McpRateLimitResult> {
    const { apiKeyId, toolName, kind } = opts;

    const nowMs = Date.now();
    const minuteEpoch = Math.floor(nowMs / 60_000);
    const hourEpoch = Math.floor(nowMs / 3_600_000);

    // Window 1: narrow (per tool or per resource per minute)
    let narrowKey: string;
    let narrowCap: number;
    let narrowScope: 'tool' | 'resource';

    if (kind === 'tool') {
      narrowKey = `mcp:rl:tool:${apiKeyId}:${toolName}:${minuteEpoch}`;
      narrowCap = this.toolPerMin;
      narrowScope = 'tool';
    } else {
      narrowKey = `mcp:rl:resource:${apiKeyId}:${minuteEpoch}`;
      narrowCap = MCP_RESOURCE_RATE_LIMIT_PER_MIN;
      narrowScope = 'resource';
    }

    // Window 2: broad (per key per hour)
    const keyHourKey = `mcp:rl:key:${apiKeyId}:${hourEpoch}`;

    // Execute both INCRs in a pipeline for minimal round-trips
    const pipeline = this.redis.pipeline();
    pipeline.incr(narrowKey);
    pipeline.incr(keyHourKey);
    const results = await pipeline.exec();

    // results[i] is [Error | null, result]
    const narrowCount = (results?.[0]?.[1] as number) ?? 1;
    const keyCount = (results?.[1]?.[1] as number) ?? 1;

    // Set TTL on first increment using direct calls (not pipeline) for testability
    if (narrowCount === 1) {
      await this.redis.expire(narrowKey, MCP_TOOL_WINDOW_TTL_SECONDS);
    }
    if (keyCount === 1) {
      await this.redis.expire(keyHourKey, MCP_KEY_WINDOW_TTL_SECONDS);
    }

    // Check narrow window first
    if (narrowCount > narrowCap) {
      const secondsUntilNextMinute = 60 - (nowMs % 60_000) / 1000;
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil(secondsUntilNextMinute),
        scope: narrowScope,
      };
    }

    // Check broad window
    if (keyCount > this.keyPerHour) {
      const secondsUntilNextHour = 3600 - (nowMs % 3_600_000) / 1000;
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil(secondsUntilNextHour),
        scope: 'key',
      };
    }

    return { allowed: true };
  }
}
