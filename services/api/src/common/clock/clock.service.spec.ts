/**
 * ClockService unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { DateTime } from 'luxon';
import { ClockService } from './clock.service.js';

describe('ClockService', () => {
  let service: ClockService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [ClockService],
    }).compile();

    service = module.get<ClockService>(ClockService);
  });

  afterEach(() => {
    // Always reset override after each test.
    service.setSystemTime(null);
    // Restore NODE_ENV if we changed it.
    process.env['NODE_ENV'] = 'test';
  });

  // ──────────────────────────────────────────────────────────────────────────────
  // nowUtc() default behaviour
  // ──────────────────────────────────────────────────────────────────────────────

  it('nowUtc() returns a DateTime in UTC zone', () => {
    const now = service.nowUtc();
    expect(now.zoneName).toBe('UTC');
  });

  it('nowUtc() returns a fresh DateTime on each call (real clock advances)', async () => {
    const t1 = service.nowUtc();
    // Wait a tick so the real clock can advance slightly.
    await new Promise<void>((r) => setTimeout(r, 1));
    const t2 = service.nowUtc();
    // t2 must be >= t1 (real time only moves forward).
    expect(t2.toMillis()).toBeGreaterThanOrEqual(t1.toMillis());
  });

  // ──────────────────────────────────────────────────────────────────────────────
  // setSystemTime(fixed) overrides nowUtc()
  // ──────────────────────────────────────────────────────────────────────────────

  it('setSystemTime(fixed) makes nowUtc() return the fixed instant', () => {
    const fixed = DateTime.fromISO('2024-06-15T14:00:00.000Z', { zone: 'UTC' });
    service.setSystemTime(fixed);

    const result = service.nowUtc();
    expect(result.toMillis()).toBe(fixed.toMillis());
    expect(result.zoneName).toBe('UTC');
  });

  it('nowUtc() returns the same fixed instant on repeated calls while override is active', () => {
    const fixed = DateTime.fromISO('2024-01-01T00:00:00.000Z', { zone: 'UTC' });
    service.setSystemTime(fixed);

    expect(service.nowUtc().toMillis()).toBe(fixed.toMillis());
    expect(service.nowUtc().toMillis()).toBe(fixed.toMillis());
  });

  // ──────────────────────────────────────────────────────────────────────────────
  // setSystemTime(null) reverts to real clock
  // ──────────────────────────────────────────────────────────────────────────────

  it('setSystemTime(null) reverts to real clock after a fixed override', () => {
    const pastFixed = DateTime.fromISO('2000-01-01T00:00:00.000Z', { zone: 'UTC' });
    service.setSystemTime(pastFixed);
    expect(service.nowUtc().toMillis()).toBe(pastFixed.toMillis());

    service.setSystemTime(null);
    // After reset, nowUtc() should be current time (well past year 2000).
    const now = service.nowUtc();
    expect(now.toMillis()).toBeGreaterThan(pastFixed.toMillis());
  });

  // ──────────────────────────────────────────────────────────────────────────────
  // setSystemTime is a no-op in production
  // ──────────────────────────────────────────────────────────────────────────────

  it('setSystemTime is a no-op in production (NODE_ENV=production)', () => {
    process.env['NODE_ENV'] = 'production';

    const fixed = DateTime.fromISO('2001-01-01T00:00:00.000Z', { zone: 'UTC' });
    service.setSystemTime(fixed);

    // The clock should NOT be fixed — nowUtc() returns real time.
    const result = service.nowUtc();
    expect(result.toMillis()).toBeGreaterThan(fixed.toMillis());
  });
});
