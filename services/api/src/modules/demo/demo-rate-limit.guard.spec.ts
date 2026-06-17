import { Test } from '@nestjs/testing';
import { ExecutionContext, HttpException, HttpStatus } from '@nestjs/common';
import { DemoRateLimitGuard, DEMO_RATE_LIMIT_PER_MINUTE } from './demo-rate-limit.guard.js';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service.js';

function makeCtx(ip: string, forwardedFor?: string): ExecutionContext {
  const headers: Record<string, string> = {};
  if (forwardedFor) headers['x-forwarded-for'] = forwardedFor;
  const req = { ip, headers };
  return {
    switchToHttp: () => ({
      getRequest: () => req,
    }),
  } as unknown as ExecutionContext;
}

describe('DemoRateLimitGuard', () => {
  let guard: DemoRateLimitGuard;
  const mockRateLimit = { consume: jest.fn() };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [DemoRateLimitGuard, { provide: RateLimitService, useValue: mockRateLimit }],
    }).compile();

    guard = module.get(DemoRateLimitGuard);
    jest.clearAllMocks();
  });

  it('DEMO_RATE_LIMIT_PER_MINUTE constant equals 20', () => {
    expect(DEMO_RATE_LIMIT_PER_MINUTE).toBe(20);
  });

  it('returns true when the IP is within the rate limit', async () => {
    mockRateLimit.consume.mockResolvedValue({ allowed: true, remaining: 19, resetAt: 0 });
    const result = await guard.canActivate(makeCtx('1.2.3.4'));
    expect(result).toBe(true);
    expect(mockRateLimit.consume).toHaveBeenCalledWith(
      'demo:ip:1.2.3.4',
      DEMO_RATE_LIMIT_PER_MINUTE,
    );
  });

  it('passes DEMO_RATE_LIMIT_PER_MINUTE (20) to consume', async () => {
    mockRateLimit.consume.mockResolvedValue({ allowed: true, remaining: 15, resetAt: 0 });
    await guard.canActivate(makeCtx('2.3.4.5'));
    expect(mockRateLimit.consume).toHaveBeenCalledWith('demo:ip:2.3.4.5', 20);
  });

  it('uses the first X-Forwarded-For hop', async () => {
    mockRateLimit.consume.mockResolvedValue({ allowed: true, remaining: 19, resetAt: 0 });
    await guard.canActivate(makeCtx('127.0.0.1', '10.0.0.1, 10.0.0.2'));
    expect(mockRateLimit.consume).toHaveBeenCalledWith(
      'demo:ip:10.0.0.1',
      DEMO_RATE_LIMIT_PER_MINUTE,
    );
  });

  it('throws 429 with rate_limited code when not allowed', async () => {
    mockRateLimit.consume.mockResolvedValue({ allowed: false, remaining: 0, resetAt: 0 });

    await expect(guard.canActivate(makeCtx('5.5.5.5'))).rejects.toThrow(HttpException);

    try {
      await guard.canActivate(makeCtx('5.5.5.5'));
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(HttpException);
      const ex = err as HttpException;
      expect(ex.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      const body = ex.getResponse() as { errors: Array<{ code: string }> };
      expect(body.errors[0].code).toBe('rate_limited');
    }
  });
});
