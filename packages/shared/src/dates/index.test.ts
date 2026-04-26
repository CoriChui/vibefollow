import { DateTime } from 'luxon';
import { parseInZone, addHours, within } from './index';

describe('date utilities', () => {
  it('confirms TZ=UTC sanity check', () => {
    expect(process.env.TZ).toBe('UTC');
  });

  describe('parseInZone', () => {
    it('interprets a naive ISO string in the supplied zone, NOT local', () => {
      // "2026-06-15T10:00:00" is noon in New_York (UTC-4), which is 14:00 UTC
      const dt = parseInZone('2026-06-15T10:00:00', 'America/New_York');
      expect(dt.zoneName).toBe('America/New_York');
      expect(dt.hour).toBe(10);
      // Absolute UTC offset for Eastern Daylight Time is -4h
      expect(dt.toUTC().hour).toBe(14);
    });

    it('does not interpret naive ISO in system/local zone', () => {
      const dtNewYork = parseInZone('2026-01-15T12:00:00', 'America/New_York');
      const dtLA = parseInZone('2026-01-15T12:00:00', 'America/Los_Angeles');
      // Both show hour 12 locally but differ in UTC
      expect(dtNewYork.hour).toBe(12);
      expect(dtLA.hour).toBe(12);
      // EST is UTC-5, PST is UTC-8
      expect(dtNewYork.toUTC().hour).toBe(17);
      expect(dtLA.toUTC().hour).toBe(20);
    });
  });

  describe('addHours', () => {
    it('crosses spring-forward DST (America/Los_Angeles, 2026-03-08)', () => {
      // 2026 spring-forward: 2026-03-08 02:00 PST -> 03:00 PDT
      // Adding 3 hours to 01:00 PST = 05:00 PDT (not 04:00 as naive wall-clock math would give)
      const before = parseInZone('2026-03-08T01:00:00', 'America/Los_Angeles');
      const after = addHours(before, 3);
      // In wall-clock: 01:00 + 1h = 02:00 (doesn't exist, skipped) + 1h = 04:00 PDT (wall)
      // Luxon adds real duration: 01:00 PST + 3h = 05:00 PDT
      expect(after.setZone('America/Los_Angeles').hour).toBe(5);
    });

    it('crosses fall-back DST (America/Los_Angeles, 2026-11-01)', () => {
      // 2026 fall-back: 2026-11-01 02:00 PDT -> 01:00 PST
      // 00:00 PDT (UTC-7) = 07:00 UTC. Adding 3 real hours = 10:00 UTC.
      // After the clock falls back, 10:00 UTC = 02:00 PST (UTC-8).
      // Wall clock shows 2, not 3, because the hour 01:xx repeats.
      const before = parseInZone('2026-11-01T00:00:00', 'America/Los_Angeles');
      const after = addHours(before, 3);
      expect(after.setZone('America/Los_Angeles').hour).toBe(2);
    });
  });

  describe('within', () => {
    it('returns true for time inside midnight-spanning quiet window (22:00–08:00)', () => {
      // 23:30 is inside 22:00–08:00
      const dt = DateTime.fromISO('2026-06-15T23:30:00', { zone: 'UTC' });
      expect(within('22:00', '08:00', dt, 'UTC')).toBe(true);
    });

    it('returns true for early morning inside midnight-spanning quiet window (22:00–08:00)', () => {
      // 03:00 is inside 22:00–08:00
      const dt = DateTime.fromISO('2026-06-15T03:00:00', { zone: 'UTC' });
      expect(within('22:00', '08:00', dt, 'UTC')).toBe(true);
    });

    it('returns false for time outside midnight-spanning quiet window (22:00–08:00)', () => {
      // 10:00 is outside 22:00–08:00
      const dt = DateTime.fromISO('2026-06-15T10:00:00', { zone: 'UTC' });
      expect(within('22:00', '08:00', dt, 'UTC')).toBe(false);
    });

    it('returns true for time inside same-day quiet window (12:00–14:00)', () => {
      const dt = DateTime.fromISO('2026-06-15T13:00:00', { zone: 'UTC' });
      expect(within('12:00', '14:00', dt, 'UTC')).toBe(true);
    });

    it('returns false for time outside same-day quiet window (12:00–14:00)', () => {
      const dt = DateTime.fromISO('2026-06-15T15:00:00', { zone: 'UTC' });
      expect(within('12:00', '14:00', dt, 'UTC')).toBe(false);
    });

    it('evaluates times in the correct zone, not UTC', () => {
      // 08:00 UTC is 00:00 PST (UTC-8). In PST that IS inside the 22:00–08:00 window.
      const dtUTC = DateTime.fromISO('2026-01-15T08:00:00Z');
      expect(within('22:00', '08:00', dtUTC, 'America/Los_Angeles')).toBe(true);
    });
  });
});
