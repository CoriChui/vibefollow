import { warmupHourlyBudget } from './warmup.js';

describe('warmupHourlyBudget', () => {
  // Anchor: dkim_verified_at fixed in the past; "now" walks forward day by day.
  const VERIFIED = new Date('2026-05-01T00:00:00Z');
  function nowAfter(days: number): Date {
    return new Date(VERIFIED.getTime() + days * 86_400_000);
  }

  it('returns 0 when domain is never verified (defensive against upstream gate failure)', () => {
    expect(warmupHourlyBudget(null, new Date())).toBe(0);
  });

  it('returns 4/h on day 0 (just verified, < 24h elapsed)', () => {
    expect(warmupHourlyBudget(VERIFIED, nowAfter(0))).toBe(4);
  });

  it('returns 4/h on day 1', () => {
    expect(warmupHourlyBudget(VERIFIED, nowAfter(1))).toBe(4);
  });

  it('steps up to 17/h on day 2', () => {
    expect(warmupHourlyBudget(VERIFIED, nowAfter(2))).toBe(17);
  });

  it('stays at 17/h on day 3', () => {
    expect(warmupHourlyBudget(VERIFIED, nowAfter(3))).toBe(17);
  });

  it('steps to 33/h on day 4', () => {
    expect(warmupHourlyBudget(VERIFIED, nowAfter(4))).toBe(33);
  });

  it('stays at 33/h on day 6', () => {
    expect(warmupHourlyBudget(VERIFIED, nowAfter(6))).toBe(33);
  });

  it('steps to 50/h on day 7', () => {
    expect(warmupHourlyBudget(VERIFIED, nowAfter(7))).toBe(50);
  });

  it('stays at 50/h on day 9', () => {
    expect(warmupHourlyBudget(VERIFIED, nowAfter(9))).toBe(50);
  });

  it('steps to 125/h on day 10', () => {
    expect(warmupHourlyBudget(VERIFIED, nowAfter(10))).toBe(125);
  });

  it('stays at 125/h on day 13', () => {
    expect(warmupHourlyBudget(VERIFIED, nowAfter(13))).toBe(125);
  });

  it('steps to 250/h on day 14', () => {
    expect(warmupHourlyBudget(VERIFIED, nowAfter(14))).toBe(250);
  });

  it('stays at 250/h on day 16', () => {
    expect(warmupHourlyBudget(VERIFIED, nowAfter(16))).toBe(250);
  });

  it('steps to 416/h on day 17', () => {
    expect(warmupHourlyBudget(VERIFIED, nowAfter(17))).toBe(416);
  });

  it('stays at 416/h on day 20', () => {
    expect(warmupHourlyBudget(VERIFIED, nowAfter(20))).toBe(416);
  });

  it('returns null (warmup complete) on day 21', () => {
    expect(warmupHourlyBudget(VERIFIED, nowAfter(21))).toBeNull();
  });

  it('returns null indefinitely after day 21', () => {
    expect(warmupHourlyBudget(VERIFIED, nowAfter(100))).toBeNull();
    expect(warmupHourlyBudget(VERIFIED, nowAfter(365))).toBeNull();
  });

  it('handles future verified_at (clock skew) by treating as day-0', () => {
    const future = new Date(VERIFIED.getTime() + 60_000); // 1 minute ahead of "now"
    expect(warmupHourlyBudget(future, VERIFIED)).toBe(4);
  });
});
