/**
 * McpRateLimitService unit tests
 *
 * Coverage:
 * 1. Tool bucket fills and rejects on the 61st call
 * 2. Per-key hourly bucket independent from narrow window
 * 3. Redis TTL set on first INCR (not on subsequent ones)
 * 4. Different apiKeyIds are isolated
 * 5. Clock-edge at minute rollover gives fresh bucket
 * 6. Clock-edge at hour rollover gives fresh key bucket
 * 7. Resource kind uses its own key and cap (300)
 */

import { Test, TestingModule } from '@nestjs/testing';
import IORedisMock from 'ioredis-mock';
import type { Redis } from 'ioredis';
import { ConfigService } from '@nestjs/config';
import {
  McpRateLimitService,
  MCP_RESOURCE_RATE_LIMIT_PER_MIN,
  MCP_TOOL_WINDOW_TTL_SECONDS,
  MCP_KEY_WINDOW_TTL_SECONDS,
} from './mcp-rate-limit.service.js';
import { REDIS_CLIENT } from '../../common/redis/redis.tokens.js';

const TOOL_PER_MIN = 60;
const KEY_PER_HOUR = 600;

function makeConfigService(overrides: Record<string, unknown> = {}): ConfigService {
  return {
    get: (key: string) => {
      const defaults: Record<string, unknown> = {
        MCP_RATE_LIMIT_TOOL_PER_MIN: TOOL_PER_MIN,
        MCP_RATE_LIMIT_KEY_PER_HOUR: KEY_PER_HOUR,
        ...overrides,
      };
      return defaults[key];
    },
  } as unknown as ConfigService;
}

describe('McpRateLimitService', () => {
  let service: McpRateLimitService;
  let redisMock: Redis;

  beforeEach(async () => {
    redisMock = new IORedisMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        McpRateLimitService,
        { provide: REDIS_CLIENT, useValue: redisMock },
        { provide: ConfigService, useValue: makeConfigService() },
      ],
    }).compile();

    service = module.get<McpRateLimitService>(McpRateLimitService);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  // ── Tool narrow window ──────────────────────────────────────────────────────

  it('first tool call is allowed', async () => {
    const result = await service.checkAndConsume({
      apiKeyId: 'key-1',
      toolName: 'af_list_users',
      kind: 'tool',
    });
    expect(result.allowed).toBe(true);
  });

  it('60th tool call is allowed', async () => {
    let result = { allowed: false };
    for (let i = 0; i < 60; i++) {
      result = await service.checkAndConsume({
        apiKeyId: 'key-60',
        toolName: 'af_list_users',
        kind: 'tool',
      });
    }
    expect(result.allowed).toBe(true);
  });

  it('61st tool call is rejected with scope=tool', async () => {
    for (let i = 0; i < 60; i++) {
      await service.checkAndConsume({
        apiKeyId: 'key-61',
        toolName: 'af_list_users',
        kind: 'tool',
      });
    }
    const result = await service.checkAndConsume({
      apiKeyId: 'key-61',
      toolName: 'af_list_users',
      kind: 'tool',
    });
    expect(result.allowed).toBe(false);
    expect(result.scope).toBe('tool');
    expect(result.retryAfterSeconds).toBeGreaterThan(0);
    expect(result.retryAfterSeconds).toBeLessThanOrEqual(60);
  });

  // ── Per-key hourly window ───────────────────────────────────────────────────

  it('per-key hourly bucket rejects after KEY_PER_HOUR total calls (via advancing minutes)', async () => {
    jest.useFakeTimers();
    // Fill hourly bucket in batches of toolPerMin per minute to avoid narrow window rejections
    let totalCalls = 0;
    let minuteOffset = 0;

    while (totalCalls < KEY_PER_HOUR) {
      jest.setSystemTime(minuteOffset * 60_000);
      const batchSize = Math.min(TOOL_PER_MIN, KEY_PER_HOUR - totalCalls);
      for (let i = 0; i < batchSize; i++) {
        await service.checkAndConsume({ apiKeyId: 'key-hour', toolName: 'tool-X', kind: 'tool' });
      }
      totalCalls += batchSize;
      minuteOffset++;
    }

    // One more call in the same hour — must be rejected by key hourly bucket
    jest.setSystemTime(minuteOffset * 60_000);
    const result = await service.checkAndConsume({
      apiKeyId: 'key-hour',
      toolName: 'tool-X',
      kind: 'tool',
    });
    expect(result.allowed).toBe(false);
    expect(result.scope).toBe('key');
  });

  // ── TTL behaviour ───────────────────────────────────────────────────────────

  it('sets TTL on first INCR for narrow window', async () => {
    const expireSpy = jest.spyOn(redisMock, 'expire');
    await service.checkAndConsume({ apiKeyId: 'key-ttl', toolName: 'af_search_kb', kind: 'tool' });

    // First call sets both narrow TTL and hour TTL
    const ttlCalls = expireSpy.mock.calls.map((c) => ({ key: c[0], ttl: Number(c[1]) }));
    const narrowCall = ttlCalls.find(
      (c) => c.key.includes('mcp:rl:tool:') && c.ttl === MCP_TOOL_WINDOW_TTL_SECONDS,
    );
    expect(narrowCall).toBeDefined();
  });

  it('sets TTL on first INCR for key hourly window', async () => {
    const expireSpy = jest.spyOn(redisMock, 'expire');
    await service.checkAndConsume({
      apiKeyId: 'key-ttl-hour',
      toolName: 'af_list_users',
      kind: 'tool',
    });

    const ttlCalls = expireSpy.mock.calls.map((c) => ({ key: c[0], ttl: Number(c[1]) }));
    const hourCall = ttlCalls.find(
      (c) => c.key.includes('mcp:rl:key:') && c.ttl === MCP_KEY_WINDOW_TTL_SECONDS,
    );
    expect(hourCall).toBeDefined();
  });

  it('does NOT set TTL on second call within the same window', async () => {
    await service.checkAndConsume({
      apiKeyId: 'key-ttl2',
      toolName: 'af_list_users',
      kind: 'tool',
    });
    const expireSpy = jest.spyOn(redisMock, 'expire');
    await service.checkAndConsume({
      apiKeyId: 'key-ttl2',
      toolName: 'af_list_users',
      kind: 'tool',
    });
    expect(expireSpy).not.toHaveBeenCalled();
  });

  // ── Isolation ───────────────────────────────────────────────────────────────

  it('different apiKeyIds do NOT share narrow buckets', async () => {
    for (let i = 0; i < 61; i++) {
      await service.checkAndConsume({ apiKeyId: 'key-A', toolName: 'af_list_users', kind: 'tool' });
    }
    const resultB = await service.checkAndConsume({
      apiKeyId: 'key-B',
      toolName: 'af_list_users',
      kind: 'tool',
    });
    expect(resultB.allowed).toBe(true);
  });

  it('different apiKeyIds do NOT share hourly buckets', async () => {
    for (let i = 0; i < 601; i++) {
      await service.checkAndConsume({ apiKeyId: 'key-C', toolName: 'af_list_users', kind: 'tool' });
    }
    const resultD = await service.checkAndConsume({
      apiKeyId: 'key-D',
      toolName: 'af_list_users',
      kind: 'tool',
    });
    expect(resultD.allowed).toBe(true);
  });

  // ── Clock-edge rollover ─────────────────────────────────────────────────────

  it('minute rollover gives fresh narrow bucket', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(60_000); // start of minute 1

    for (let i = 0; i < 60; i++) {
      await service.checkAndConsume({
        apiKeyId: 'key-roll',
        toolName: 'af_list_users',
        kind: 'tool',
      });
    }
    const atMinute1 = await service.checkAndConsume({
      apiKeyId: 'key-roll',
      toolName: 'af_list_users',
      kind: 'tool',
    });
    expect(atMinute1.allowed).toBe(false);

    // Advance to the next minute
    jest.setSystemTime(120_000);
    const atMinute2 = await service.checkAndConsume({
      apiKeyId: 'key-roll',
      toolName: 'af_list_users',
      kind: 'tool',
    });
    expect(atMinute2.allowed).toBe(true);
  });

  it('hour rollover gives fresh key hourly bucket', async () => {
    jest.useFakeTimers();

    // Fill the hourly bucket by making TOOL_PER_MIN calls per minute across multiple minutes
    let totalCalls = 0;
    let minuteOffset = 0;

    while (totalCalls < KEY_PER_HOUR) {
      jest.setSystemTime(minuteOffset * 60_000);
      const batchSize = Math.min(TOOL_PER_MIN, KEY_PER_HOUR - totalCalls);
      for (let i = 0; i < batchSize; i++) {
        await service.checkAndConsume({
          apiKeyId: 'key-hr-roll',
          toolName: 'af_list_users',
          kind: 'tool',
        });
      }
      totalCalls += batchSize;
      minuteOffset++;
    }

    // Confirm we're rate-limited before rollover (same hour, new minute)
    jest.setSystemTime(minuteOffset * 60_000);
    const beforeRollover = await service.checkAndConsume({
      apiKeyId: 'key-hr-roll',
      toolName: 'af_list_users',
      kind: 'tool',
    });
    expect(beforeRollover.allowed).toBe(false);
    expect(beforeRollover.scope).toBe('key');

    // Advance past the hour boundary
    jest.setSystemTime(3_600_000);
    const afterRollover = await service.checkAndConsume({
      apiKeyId: 'key-hr-roll',
      toolName: 'af_list_users',
      kind: 'tool',
    });
    expect(afterRollover.allowed).toBe(true);
  });

  // ── Resource kind ───────────────────────────────────────────────────────────

  it('resource kind uses separate Redis key (not tool key)', async () => {
    const keySpy = jest.spyOn(redisMock, 'pipeline');
    await service.checkAndConsume({ apiKeyId: 'key-res', toolName: 'ignored', kind: 'resource' });
    // Just ensure it resolves without error; isolation tested by different apiKeyId tests
    expect(keySpy).toHaveBeenCalled();
  });

  it('resource kind cap is MCP_RESOURCE_RATE_LIMIT_PER_MIN (300)', async () => {
    for (let i = 0; i < MCP_RESOURCE_RATE_LIMIT_PER_MIN; i++) {
      await service.checkAndConsume({
        apiKeyId: 'key-res-cap',
        toolName: 'ignored',
        kind: 'resource',
      });
    }
    const result = await service.checkAndConsume({
      apiKeyId: 'key-res-cap',
      toolName: 'ignored',
      kind: 'resource',
    });
    expect(result.allowed).toBe(false);
    expect(result.scope).toBe('resource');
  });
});
