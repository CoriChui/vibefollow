import { Test } from '@nestjs/testing';
import { HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DemoBudgetService, DEMO_RUN_COST_USD } from './demo-budget.service.js';
import { REDIS_CLIENT } from '../../common/redis/redis.tokens.js';

const SCALE = 10_000;

describe('DemoBudgetService', () => {
  let service: DemoBudgetService;
  const mockRedis = {
    incrby: jest.fn(),
    expire: jest.fn(),
  };
  const mockConfig = {
    get: jest.fn(),
  };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        DemoBudgetService,
        { provide: REDIS_CLIENT, useValue: mockRedis },
        { provide: ConfigService, useValue: mockConfig },
      ],
    }).compile();

    service = module.get(DemoBudgetService);
    jest.clearAllMocks();
    mockConfig.get.mockReturnValue(25); // default cap $25
    mockRedis.expire.mockResolvedValue(1);
  });

  it('allows when spend is under the cap', async () => {
    // First run: total = DEMO_RUN_COST_USD = 0.01, cap = 25
    const increment = Math.round(DEMO_RUN_COST_USD * SCALE);
    mockRedis.incrby.mockResolvedValue(increment); // first write
    await expect(service.assertWithinDailyCap()).resolves.toBeUndefined();
    expect(mockRedis.incrby).toHaveBeenCalled();
  });

  it('allows when spend equals the cap exactly', async () => {
    const cap = 25;
    const totalAtCap = Math.round(cap * SCALE); // exactly at cap
    mockRedis.incrby.mockResolvedValue(totalAtCap);
    await expect(service.assertWithinDailyCap()).resolves.toBeUndefined();
  });

  it('throws 429 demo_over_capacity when spend exceeds the cap', async () => {
    const cap = 25;
    const overCap = Math.round(cap * SCALE) + 1; // one unit over
    mockRedis.incrby.mockResolvedValue(overCap);

    await expect(service.assertWithinDailyCap()).rejects.toThrow(HttpException);

    try {
      await service.assertWithinDailyCap();
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(HttpException);
      const ex = err as HttpException;
      expect(ex.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      const body = ex.getResponse() as { errors: Array<{ code: string }> };
      expect(body.errors[0].code).toBe('demo_over_capacity');
    }
  });

  it('sets TTL on first write (when newCount equals increment)', async () => {
    const increment = Math.round(DEMO_RUN_COST_USD * SCALE);
    mockRedis.incrby.mockResolvedValue(increment);
    await service.assertWithinDailyCap();
    expect(mockRedis.expire).toHaveBeenCalledWith(
      expect.stringContaining('demo:daily_spend:'),
      26 * 60 * 60,
    );
  });

  it('does not set TTL on subsequent writes', async () => {
    const increment = Math.round(DEMO_RUN_COST_USD * SCALE);
    // Return a value larger than increment (not the first write)
    mockRedis.incrby.mockResolvedValue(increment * 2);
    await service.assertWithinDailyCap();
    expect(mockRedis.expire).not.toHaveBeenCalled();
  });
});
