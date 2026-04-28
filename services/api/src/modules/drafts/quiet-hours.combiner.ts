/**
 * Quiet-hours combiner.
 *
 * Combines project-level quiet hours AND per-user night hours (22:00–08:00 in
 * user-local TZ) to compute the next valid send instant.
 *
 * Strategy:
 *   1. Push candidate out of project quiet-hours window.
 *   2. If userTz is provided, push candidate out of user-local night hours.
 *   3. Take the LATER of the two results.
 *   4. Iterate up to MAX_ITERATIONS=3 total (handles the case where pushing out
 *      of one window lands inside the other).
 *   5. If after MAX_ITERATIONS the result is still inside one of the windows,
 *      fall back to `candidate.plus({ hours: 8 })` and log a warning.
 *
 * NOTE — Per-user TZ stand-in:
 *   When TrackedUser.timezone is null (GeoIP not yet resolved), the combiner
 *   falls back to project-only quiet hours and skips the user-window check.
 *   This seam will be filled when GeoIP runs in a later release.
 *
 * NOTE — Impossibility guard:
 *   Theoretically, two quiet windows could cover all 24 hours (impossible with
 *   current defaults of 22–08 + 22–08 but possible via configuration). The
 *   3-iteration cap + 8-hour fallback handles this edge case gracefully.
 *
 * All math is done via Luxon. Returns UTC DateTime.
 */

import { DateTime } from 'luxon';
import { pushOutOfQuietHours } from '../ai-engine/quiet-hours.js';

const MAX_ITERATIONS = 3;

/**
 * Combines project-level quiet hours AND per-user night hours.
 * Iterates up to MAX_ITERATIONS to settle the candidate outside both windows.
 *
 * @param candidate          - Proposed send instant (any timezone; converted internally).
 * @param projectTz          - IANA timezone string for the project (e.g. 'America/Los_Angeles').
 * @param userTz             - IANA timezone string for the tracked user, or null.
 * @param projectQuietStart  - Project quiet hours start (inclusive), 0-23.
 * @param projectQuietEnd    - Project quiet hours end (exclusive), 0-23.
 * @param userNightStart     - Per-user night start (inclusive), 0-23. Default 22.
 * @param userNightEnd       - Per-user night end (exclusive), 0-23. Default 8.
 * @returns                  - Adjusted DateTime in UTC.
 */
export function combineQuietHours(
  candidate: DateTime,
  projectTz: string,
  userTz: string | null,
  projectQuietStart: number,
  projectQuietEnd: number,
  userNightStart = 22,
  userNightEnd = 8,
): DateTime {
  let current = candidate.toUTC();

  for (let i = 0; i < MAX_ITERATIONS; i++) {
    const afterProject = pushOutOfQuietHours(
      current,
      projectTz,
      projectQuietStart,
      projectQuietEnd,
    );

    let afterUser: DateTime;
    if (userTz !== null) {
      afterUser = pushOutOfQuietHours(current, userTz, userNightStart, userNightEnd);
    } else {
      // Fall back to project-only when userTz is null.
      afterUser = current;
    }

    // Take the later of the two push results.
    const next = afterProject > afterUser ? afterProject : afterUser;

    if (next.valueOf() === current.valueOf()) {
      // No movement — candidate is already outside both windows.
      return current;
    }

    current = next;
  }

  // After MAX_ITERATIONS, check if we are still inside either window.
  const settled = pushOutOfQuietHours(current, projectTz, projectQuietStart, projectQuietEnd);
  const settledUser =
    userTz !== null ? pushOutOfQuietHours(current, userTz, userNightStart, userNightEnd) : current;

  const stillInsideProject = settled.valueOf() !== current.valueOf();
  const stillInsideUser = settledUser.valueOf() !== current.valueOf();

  if (stillInsideProject || stillInsideUser) {
    // Hard fallback: push 8 hours forward.
    // This can only happen when two windows collectively cover 24 hours,
    // which is impossible with default settings but possible via config.
    console.warn(
      {
        candidate: candidate.toISO(),
        projectTz,
        userTz,
        projectQuietStart,
        projectQuietEnd,
        userNightStart,
        userNightEnd,
        iterations: MAX_ITERATIONS,
      },
      'combineQuietHours: could not settle outside quiet windows after max iterations — falling back to +8h',
    );
    return current.plus({ hours: 8 });
  }

  return current;
}
