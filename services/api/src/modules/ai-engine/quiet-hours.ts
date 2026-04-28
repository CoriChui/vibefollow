/**
 * Quiet-hours helper.
 *
 * Pushes a candidate deadline DateTime forward if it falls inside the
 * project's quiet-hours window, ensuring emails are never scheduled during
 * unsociable hours.
 *
 * Midnight-wrapping windows (quietStart > quietEnd, e.g. start=22, end=8):
 *   The window wraps past midnight, so an hour is "inside" if:
 *     hour >= quietStart  OR  hour < quietEnd
 *   When the candidate falls inside, it is pushed to the next occurrence of
 *   quietEnd in the project timezone (which may be the same calendar day if
 *   quietEnd hasn't passed yet, or the next day if it already has).
 *
 * Non-wrapping windows (quietStart <= quietEnd, e.g. start=10, end=18):
 *   The window is a contiguous daytime block; an hour is "inside" if:
 *     hour >= quietStart  AND  hour < quietEnd
 *   When the candidate falls inside, it is pushed to quietEnd on the same
 *   calendar day.
 *
 * Boundary semantics:
 *   - hour == quietStart → inside (≥ start)
 *   - hour == quietEnd   → outside (< end is false, so not inside)
 *
 * All arithmetic is done in the project timezone. The returned DateTime is
 * always converted back to UTC before returning.
 */

import { DateTime } from 'luxon';

/**
 * Returns true if `hour` falls inside the quiet-hours window [quietStart, quietEnd).
 * Handles midnight-wrapping windows (quietStart > quietEnd).
 */
function isInsideQuietHours(hour: number, quietStart: number, quietEnd: number): boolean {
  if (quietStart >= quietEnd) {
    // Midnight-wrapping window: e.g. 22→8 means 22,23,0,1,...,7 are quiet.
    return hour >= quietStart || hour < quietEnd;
  }
  // Contiguous window: e.g. 10→18 means 10,11,...,17 are quiet.
  return hour >= quietStart && hour < quietEnd;
}

/**
 * Push `candidate` out of the quiet-hours window if it falls inside it.
 *
 * @param candidate   - The proposed deadline (any timezone; converted internally).
 * @param tz          - IANA timezone string for the project (e.g. 'America/New_York').
 * @param quietStart  - Start of quiet hours (inclusive), 0-23 in project timezone.
 * @param quietEnd    - End of quiet hours (exclusive), 0-23 in project timezone.
 * @returns           - The adjusted DateTime in UTC.
 */
export function pushOutOfQuietHours(
  candidate: DateTime,
  tz: string,
  quietStart: number,
  quietEnd: number,
): DateTime {
  // Work entirely in the project timezone.
  const local = candidate.setZone(tz);
  const localHour = local.hour;

  if (!isInsideQuietHours(localHour, quietStart, quietEnd)) {
    // Already outside quiet hours — return as UTC with no adjustment.
    return candidate.toUTC();
  }

  // The candidate is inside the quiet window. Find the next occurrence of
  // quietEnd in the project timezone.
  //
  // Construct quietEnd on the same calendar day at 00 minutes.
  let target = local.set({ hour: quietEnd, minute: 0, second: 0, millisecond: 0 });

  // If that target is in the past relative to `local` (which happens when the
  // quiet window has already passed quietEnd for today in a non-wrapping window,
  // or always for midnight-wrapping windows when we land before quietEnd),
  // advance by one calendar day.
  if (target <= local) {
    target = target.plus({ days: 1 });
  }

  return target.toUTC();
}
