/**
 * Unit tests for pushOutOfQuietHours.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { DateTime } from 'luxon';
import { pushOutOfQuietHours } from './quiet-hours.js';

/**
 * Helper: build a DateTime in a given timezone at a specific date/time.
 * Returned as a UTC DateTime (as pushOutOfQuietHours would produce).
 */
function localDt(
  tz: string,
  year: number,
  month: number,
  day: number,
  hour: number,
  minute = 0,
): DateTime {
  return DateTime.fromObject({ year, month, day, hour, minute }, { zone: tz });
}

describe('pushOutOfQuietHours', () => {
  const TZ = 'America/New_York';

  // ── Non-wrapping window ─────────────────────────────────────────────────────
  describe('non-wrapping window (start=10, end=18)', () => {
    const quietStart = 10;
    const quietEnd = 18;

    it('leaves a time outside the window unchanged', () => {
      // 09:00 NY — before the window
      const candidate = localDt(TZ, 2024, 6, 1, 9, 0);
      const result = pushOutOfQuietHours(candidate, TZ, quietStart, quietEnd);
      // Should remain at 09:00 NY (converted to UTC)
      const resultLocal = result.setZone(TZ);
      expect(resultLocal.hour).toBe(9);
      expect(resultLocal.minute).toBe(0);
    });

    it('leaves 18:00 (equal to quietEnd) unchanged — boundary is outside', () => {
      const candidate = localDt(TZ, 2024, 6, 1, 18, 0);
      const result = pushOutOfQuietHours(candidate, TZ, quietStart, quietEnd);
      const resultLocal = result.setZone(TZ);
      expect(resultLocal.hour).toBe(18);
    });

    it('pushes a time inside the window to quietEnd same day', () => {
      // 14:00 NY — inside 10-18
      const candidate = localDt(TZ, 2024, 6, 1, 14, 0);
      const result = pushOutOfQuietHours(candidate, TZ, quietStart, quietEnd);
      const resultLocal = result.setZone(TZ);
      expect(resultLocal.hour).toBe(18);
      expect(resultLocal.minute).toBe(0);
      expect(resultLocal.day).toBe(1); // same day
    });

    it('pushes quietStart boundary (hour == quietStart) to quietEnd same day', () => {
      // 10:00 NY exactly — inside (>= start)
      const candidate = localDt(TZ, 2024, 6, 1, 10, 0);
      const result = pushOutOfQuietHours(candidate, TZ, quietStart, quietEnd);
      const resultLocal = result.setZone(TZ);
      expect(resultLocal.hour).toBe(18);
      expect(resultLocal.day).toBe(1);
    });
  });

  // ── Midnight-wrapping window ────────────────────────────────────────────────
  describe('midnight-wrapping window (start=22, end=8)', () => {
    const quietStart = 22;
    const quietEnd = 8;

    it('pushes 23:30 to 08:00 the next day (same logical boundary)', () => {
      // 23:30 NY — inside the window (>= 22)
      const candidate = localDt(TZ, 2024, 6, 1, 23, 30);
      const result = pushOutOfQuietHours(candidate, TZ, quietStart, quietEnd);
      const resultLocal = result.setZone(TZ);
      expect(resultLocal.hour).toBe(8);
      expect(resultLocal.minute).toBe(0);
      // 23:30 → next day's 08:00
      expect(resultLocal.day).toBe(2);
    });

    it('pushes 04:00 to 08:00 the same calendar day', () => {
      // 04:00 NY — inside the window (< 8)
      const candidate = localDt(TZ, 2024, 6, 1, 4, 0);
      const result = pushOutOfQuietHours(candidate, TZ, quietStart, quietEnd);
      const resultLocal = result.setZone(TZ);
      expect(resultLocal.hour).toBe(8);
      expect(resultLocal.minute).toBe(0);
      expect(resultLocal.day).toBe(1); // same calendar day since 08:00 > 04:00
    });

    it('leaves 09:00 unchanged — outside the window', () => {
      const candidate = localDt(TZ, 2024, 6, 1, 9, 0);
      const result = pushOutOfQuietHours(candidate, TZ, quietStart, quietEnd);
      const resultLocal = result.setZone(TZ);
      expect(resultLocal.hour).toBe(9);
    });

    it('leaves 21:30 unchanged — before quietStart', () => {
      const candidate = localDt(TZ, 2024, 6, 1, 21, 30);
      const result = pushOutOfQuietHours(candidate, TZ, quietStart, quietEnd);
      const resultLocal = result.setZone(TZ);
      expect(resultLocal.hour).toBe(21);
      expect(resultLocal.minute).toBe(30);
    });

    it('hour == quietStart (22) is inside — pushed to 08:00 next day', () => {
      const candidate = localDt(TZ, 2024, 6, 1, 22, 0);
      const result = pushOutOfQuietHours(candidate, TZ, quietStart, quietEnd);
      const resultLocal = result.setZone(TZ);
      expect(resultLocal.hour).toBe(8);
      expect(resultLocal.day).toBe(2);
    });

    it('hour == quietEnd (8) is outside — unchanged', () => {
      const candidate = localDt(TZ, 2024, 6, 1, 8, 0);
      const result = pushOutOfQuietHours(candidate, TZ, quietStart, quietEnd);
      const resultLocal = result.setZone(TZ);
      expect(resultLocal.hour).toBe(8);
      // The returned value should be the same as input (no push)
      expect(result.toISO()).toBe(candidate.toUTC().toISO());
    });
  });

  // ── Orchestrator test case: plan spec (e) ────────────────────────────────────
  describe('plan spec scenario: NY at 21:30, deadline_hours=3 → 08:00 next day', () => {
    it('pushes deadline from 00:30 NY (next day) to 08:00 NY (next day)', () => {
      // Evaluation at 21:30 NY + 3h deadline = 00:30 NY (next day) → inside [22,8)
      const evalTime = localDt(TZ, 2024, 6, 1, 21, 30);
      const candidate = evalTime.plus({ hours: 3 }); // 00:30 June 2 NY
      const result = pushOutOfQuietHours(candidate, TZ, 22, 8);
      const resultLocal = result.setZone(TZ);
      expect(resultLocal.hour).toBe(8);
      expect(resultLocal.minute).toBe(0);
      expect(resultLocal.day).toBe(2); // June 2
    });
  });
});
