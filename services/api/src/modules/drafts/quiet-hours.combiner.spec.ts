/**
 * quiet-hours.combiner unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * Tests use the actual pushOutOfQuietHours helper (no mock) since
 * combineQuietHours is a thin combinator around it.
 */

import { DateTime } from 'luxon';
import { combineQuietHours } from './quiet-hours.combiner.js';

// Project defaults: quiet 22:00–08:00 in project TZ.
const PROJECT_QUIET_START = 22;
const PROJECT_QUIET_END = 8;

// User-local defaults: same window (22:00–08:00).
const USER_NIGHT_START = 22;
const USER_NIGHT_END = 8;

/**
 * Helper: create a DateTime at a given UTC hour on a fixed date.
 */
function utcHour(hour: number): DateTime {
  return DateTime.utc(2024, 6, 15, hour, 0, 0);
}

describe('combineQuietHours', () => {
  // (a) Project window only (userTz = null): inside project window → pushed;
  //     outside → unchanged.
  describe('(a) project window only — userTz = null', () => {
    const projectTz = 'America/New_York'; // UTC-4 in June

    it('inside project quiet window → pushed to quietEnd in project TZ', () => {
      // UTC 23:00 = 19:00 ET — outside quiet hours; but let's pick a time inside.
      // UTC 03:00 = 23:00 ET (previous day logic) → inside 22–08 window in ET.
      const candidate = utcHour(3); // 03:00 UTC = 23:00 ET — inside 22-08

      const result = combineQuietHours(
        candidate,
        projectTz,
        null,
        PROJECT_QUIET_START,
        PROJECT_QUIET_END,
      );

      // Should be pushed to 08:00 ET = 12:00 UTC on the same day.
      expect(result.hour).toBe(12); // 08:00 ET = 12:00 UTC
      expect(result.minute).toBe(0);
      expect(result > candidate).toBe(true);
    });

    it('outside project quiet window → candidate returned unchanged', () => {
      // UTC 14:00 = 10:00 ET — outside quiet hours 22–08.
      const candidate = utcHour(14);

      const result = combineQuietHours(
        candidate,
        projectTz,
        null,
        PROJECT_QUIET_START,
        PROJECT_QUIET_END,
      );

      // Should be unchanged (already outside).
      expect(result.toISO()).toBe(candidate.toUTC().toISO());
    });
  });

  // (b) User-local window only: instant is OUTSIDE project quiet hours but
  //     INSIDE user night hours → pushed past user window end.
  describe('(b) user-local window only', () => {
    // Project TZ: UTC (so UTC times = project local times).
    // Project quiet: 10:00–12:00 (non-wrapping, mid-day for test isolation).
    // User TZ: Asia/Tokyo (UTC+9). User night: 22–08 local.
    // Pick UTC 15:00: project-local 15:00 → outside project 10-12.
    //                 Tokyo time = 15+9=00:00 next day → inside user night 22-08.

    it('outside project window but inside user night window → pushed past user night end', () => {
      const projectTz = 'UTC';
      const userTz = 'Asia/Tokyo';
      // Non-wrapping project window: quiet 10–12 UTC.
      const projectQuietStart = 10;
      const projectQuietEnd = 12;

      // UTC 15:00: Tokyo = 00:00 (inside night 22–08 in Tokyo).
      const candidate = utcHour(15);

      const result = combineQuietHours(
        candidate,
        projectTz,
        userTz,
        projectQuietStart,
        projectQuietEnd,
        USER_NIGHT_START,
        USER_NIGHT_END,
      );

      // User night ends at 08:00 Tokyo = 23:00 UTC (previous day logic handled by Luxon).
      // So result should be ≥ 23:00 UTC.
      expect(result > candidate).toBe(true);
      // Verify it's outside Tokyo night (22-08 Tokyo = 13:00-23:00 UTC)
      const tokyoHour = result.setZone('Asia/Tokyo').hour;
      const isInsideNight = tokyoHour >= 22 || tokyoHour < 8;
      expect(isInsideNight).toBe(false);
    });
  });

  // (c) Both windows overlapping: inside both → pushed past both.
  describe('(c) both windows overlapping', () => {
    it('candidate inside project window AND user window → pushed past both', () => {
      // Project TZ: America/Los_Angeles (UTC-7 in June).
      // User TZ: America/New_York (UTC-4 in June).
      // Pick UTC 06:00:
      //   LA = 23:00 → inside LA quiet 22-08 ✓
      //   NY = 02:00 → inside NY night 22-08 ✓
      const projectTz = 'America/Los_Angeles';
      const userTz = 'America/New_York';
      const candidate = utcHour(6);

      const result = combineQuietHours(
        candidate,
        projectTz,
        userTz,
        PROJECT_QUIET_START,
        PROJECT_QUIET_END,
      );

      // Result must be outside both quiet windows.
      const laHour = result.setZone('America/Los_Angeles').hour;
      const nyHour = result.setZone('America/New_York').hour;
      const insideLa = laHour >= 22 || laHour < 8;
      const insideNy = nyHour >= 22 || nyHour < 8;
      expect(insideLa).toBe(false);
      expect(insideNy).toBe(false);
      expect(result > candidate).toBe(true);
    });
  });

  // (d) Push out of project bumps INTO user window then re-pushes: result is
  //     past user window end.
  describe('(d) cascade: push out of project lands inside user window → re-pushed', () => {
    it('resolves cascading window conflict via iteration', () => {
      // Setup: two adjacent windows with no overlap between their END and next START.
      // Project TZ: 'UTC', project window: 20:00–22:00 (non-wrapping).
      // User TZ: 'UTC', user night: 22:00–08:00 (wrapping).
      // Candidate: UTC 21:00 → inside project 20-22.
      // After push → 22:00 UTC (project end) → but 22:00 = start of user night window.
      // Second iteration pushes past user night → 08:00 next day UTC.

      const projectTz = 'UTC';
      const userTz = 'UTC';
      const projectQuietStart = 20;
      const projectQuietEnd = 22;
      const candidate = utcHour(21);

      const result = combineQuietHours(
        candidate,
        projectTz,
        userTz,
        projectQuietStart,
        projectQuietEnd,
        USER_NIGHT_START,
        USER_NIGHT_END,
      );

      // 22:00 UTC is the boundary of user night (inclusive start), so it's inside.
      // The combiner must push further. Result should be 08:00 UTC next day.
      expect(result > candidate).toBe(true);
      const resultInUtc = result.setZone('UTC');
      expect(resultInUtc.hour).toBe(8); // pushed to 08:00 next day UTC
    });
  });

  // (e) userTz null → falls back to project-only check.
  describe('(e) userTz null — falls back to project-only check', () => {
    it('when userTz is null and candidate is inside project window, pushes out of project only', () => {
      const projectTz = 'UTC';
      // Candidate: 23:00 UTC — inside quiet 22–08 UTC.
      const candidate = utcHour(23);

      const result = combineQuietHours(
        candidate,
        projectTz,
        null,
        PROJECT_QUIET_START,
        PROJECT_QUIET_END,
      );

      // Should be pushed to 08:00 UTC next day.
      expect(result > candidate).toBe(true);
      expect(result.setZone('UTC').hour).toBe(8);
    });

    it('when userTz is null and candidate is outside project window, returns candidate unchanged', () => {
      const projectTz = 'UTC';
      // Candidate: 10:00 UTC — outside quiet 22–08.
      const candidate = utcHour(10);

      const result = combineQuietHours(
        candidate,
        projectTz,
        null,
        PROJECT_QUIET_START,
        PROJECT_QUIET_END,
      );

      expect(result.toISO()).toBe(candidate.toUTC().toISO());
    });
  });
});
