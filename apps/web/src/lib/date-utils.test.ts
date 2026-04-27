import { describe, it, expect } from 'vitest';
import { DateTime } from 'luxon';
import { formatInClientZone } from './date-utils';

describe('formatInClientZone', () => {
  it('renders a datetime in the supplied zone (America/Los_Angeles, pre-DST spring)', () => {
    // 2024-03-10T09:59:00Z = 01:59 PST (one minute before spring-forward)
    const dt = DateTime.fromISO('2024-03-10T09:59:00Z', { zone: 'UTC' });
    const result = formatInClientZone(dt, 'America/Los_Angeles');
    expect(result).toBe('2024-03-10 01:59');
  });

  it('handles DST forward transition (spring ahead, America/Los_Angeles)', () => {
    // 2024-03-10T10:00:00Z: clocks spring from 02:00 PST to 03:00 PDT
    // 10:00 UTC = 03:00 PDT (02:xx local time does not exist)
    const dt = DateTime.fromISO('2024-03-10T10:00:00Z', { zone: 'UTC' });
    const result = formatInClientZone(dt, 'America/Los_Angeles');
    expect(result).toBe('2024-03-10 03:00');
  });

  it('handles DST backward transition (fall back, America/Los_Angeles)', () => {
    // 2024-11-03T09:30:00Z = 01:30 PST after fall-back
    // (2am PDT = 09:00 UTC falls back to 1am PST; 09:30 UTC = 01:30 PST)
    const dt = DateTime.fromISO('2024-11-03T09:30:00Z', { zone: 'UTC' });
    const result = formatInClientZone(dt, 'America/Los_Angeles');
    expect(result).toBe('2024-11-03 01:30');
  });

  it('uses a custom format when provided', () => {
    const dt = DateTime.fromISO('2024-06-15T14:00:00Z', { zone: 'UTC' });
    const result = formatInClientZone(dt, 'America/Los_Angeles', 'MM/dd/yyyy');
    // 14:00 UTC = 07:00 PDT (UTC-7 in summer)
    expect(result).toBe('06/15/2024');
  });

  it('sanity: process.env.TZ is UTC', () => {
    expect(process.env.TZ).toBe('UTC');
  });
});
