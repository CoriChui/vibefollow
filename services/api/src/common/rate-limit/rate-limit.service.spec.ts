import { Test, TestingModule } from '@nestjs/testing';
import IORedisMock from 'ioredis-mock';
import type { Redis } from 'ioredis';
import { RateLimitService, RATE_LIMIT_PER_MINUTE, RATE_LIMIT_WINDOW_TTL_SECONDS } from './rate-limit.service.js';
import { REDIS_CLIENT } from '../redis/redis.tokens.js';

describe('RateLimitService', () => {
  let service: RateLimitService;
  let redisMock: Redis;

  beforeEach(async () => {
    redisMock = new IORedisMock() as unknown as Redis;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RateLimitService,
        { provide: REDIS_CLIENT, useValue: redisMock },
      ],
    }).compile();

    service = module.get<RateLimitService>(RateLimitService);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('first call returns allowed=true, count=1, remaining=999', async () => {
    const result = await service.consume('proj-1');
    expect(result.allowed).toBe(true);
    expect(result.count).toBe(1);
    expect(result.remaining).toBe(999);
  });

  it('1000th call returns allowed=true, count=1000, remaining=0', async () => {
    let result = { allowed: false, count: 0, remaining: 0, resetAt: 0 };
    for (let i = 0; i < 1000; i++) {
      result = await service.consume('proj-1000');
    }
    expect(result.allowed).toBe(true);
    expect(result.count).toBe(1000);
    expect(result.remaining).toBe(0);
  });

  it('1001st call returns allowed=false', async () => {
    for (let i = 0; i < 1000; i++) {
      await service.consume('proj-overflow');
    }
    const result = await service.consume('proj-overflow');
    expect(result.allowed).toBe(false);
  });

  it('sets EXPIRE to RATE_LIMIT_WINDOW_TTL_SECONDS on the first call', async () => {
    const expireSpy = jest.spyOn(redisMock, 'expire');
    await service.consume('proj-ttl');
    expect(expireSpy).toHaveBeenCalledTimes(1);
    const [, ttlArg] = expireSpy.mock.calls[0] as unknown as [string, number];
    expect(ttlArg).toBe(RATE_LIMIT_WINDOW_TTL_SECONDS);
  });

  it('does NOT call EXPIRE on subsequent calls within the same minute', async () => {
    await service.consume('proj-ttl2');
    const expireSpy = jest.spyOn(redisMock, 'expire');
    await service.consume('proj-ttl2');
    expect(expireSpy).not.toHaveBeenCalled();
  });

  it('different projectIds do NOT share buckets', async () => {
    for (let i = 0; i < 1001; i++) {
      await service.consume('proj-A');
    }
    const resultB = await service.consume('proj-B');
    expect(resultB.allowed).toBe(true);
    expect(resultB.count).toBe(1);
  });

  it('same project but different minute gets a fresh bucket', async () => {
    jest.useFakeTimers();

    // Set time to minute 0
    jest.setSystemTime(0);
    const firstCall = await service.consume('proj-newminute');
    expect(firstCall.count).toBe(1);

    // Advance to the next minute
    jest.setSystemTime(60000);
    const nextMinuteCall = await service.consume('proj-newminute');
    expect(nextMinuteCall.count).toBe(1);
    expect(nextMinuteCall.allowed).toBe(true);
  });

  it('resetAt is the start of the next minute in milliseconds', async () => {
    jest.useFakeTimers();
    const nowMs = 45000; // 45 seconds into minute 0
    jest.setSystemTime(nowMs);

    const result = await service.consume('proj-reset');
    // minuteEpoch = Math.floor(45000 / 60000) = 0; resetAt = (0 + 1) * 60000 = 60000
    expect(result.resetAt).toBe(60000);
  });

  it('RATE_LIMIT_PER_MINUTE constant equals 1000', () => {
    expect(RATE_LIMIT_PER_MINUTE).toBe(1000);
  });
});
