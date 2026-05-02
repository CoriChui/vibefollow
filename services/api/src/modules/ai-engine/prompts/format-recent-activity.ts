/**
 * formatRecentActivitySection
 *
 * Converts a list of recent user events into a prompt-ready "Recent activity"
 * section for the AI draft-generation prompt.
 *
 * This helper lives in the NON-cached dynamic portion of the prompt (build-user-prompt.ts).
 * It must NOT be moved into the prompt-cache prefix — events change per user and per call.
 *
 * Requirements: feature 08 (custom-events-draft-context)
 */

import { DateTime } from 'luxon';

export interface RecentEvent {
  name: string;
  properties: Record<string, unknown>;
  receivedAt: Date;
}

export interface FormatRecentActivityOptions {
  now: Date;
  projectTimezone: string;
  /**
   * Rough token budget for the entire section. Char-based estimate: chars / 4 ≈ tokens.
   * Hard floor: at least 3 events are always included, even if they exceed the budget.
   * Default: 600 tokens → 2400 chars.
   */
  maxTokens?: number;
}

/** Hard floor: always include at least this many events regardless of token cap. */
const HARD_FLOOR = 3;

/** Maximum events fetched upstream and passed into this function. */
const MAX_EVENTS = 20;

/**
 * Returns the relative timestamp string for a single event.
 * Computed in the project's timezone.
 *
 * Thresholds:
 *   < 1 hour  → "N min ago"
 *   < 24 hrs  → "N hours ago"
 *   1 day     → "yesterday"
 *   2-13 days → "N days ago"
 *   14+ days  → "N weeks ago"
 */
export function relativeTimestamp(eventDate: Date, now: Date, timezone: string): string {
  const eventDt = DateTime.fromJSDate(eventDate, { zone: timezone });
  const nowDt = DateTime.fromJSDate(now, { zone: timezone });

  const diffMinutes = nowDt.diff(eventDt, 'minutes').minutes;
  const diffHours = nowDt.diff(eventDt, 'hours').hours;
  const diffDays = Math.floor(nowDt.diff(eventDt, 'days').days);
  const diffWeeks = Math.floor(nowDt.diff(eventDt, 'weeks').weeks);

  if (diffMinutes < 60) {
    const mins = Math.max(1, Math.floor(diffMinutes));
    return `${mins} min ago`;
  }
  if (diffHours < 24) {
    const hrs = Math.floor(diffHours);
    return `${hrs} hours ago`;
  }
  if (diffDays === 1) {
    return 'yesterday';
  }
  if (diffDays < 14) {
    return `${diffDays} days ago`;
  }
  return `${diffWeeks} weeks ago`;
}

/**
 * Renders properties as `key: "value"` pairs.
 * - Each value truncated to 60 chars.
 * - Entire properties string truncated to ~80 chars with `…` if needed.
 */
export function formatProperties(properties: Record<string, unknown>): string {
  const entries = Object.entries(properties);
  if (entries.length === 0) return '';

  const pairs = entries.map(([key, val]) => {
    let valueStr = typeof val === 'string' ? val : JSON.stringify(val);
    if (valueStr.length > 60) {
      valueStr = valueStr.slice(0, 57) + '...';
    }
    return `${key}: "${valueStr}"`;
  });

  let result = pairs.join(', ');
  if (result.length > 80) {
    // Find a safe cut-point at or before 77 chars, then append ellipsis
    result = result.slice(0, 77) + '…';
  }
  return result;
}

/**
 * Formats a single event line.
 * Example: `- dashboard_created (yesterday) — name: "Q4 Pipeline"`
 */
export function formatEventLine(event: RecentEvent, now: Date, timezone: string): string {
  const timestamp = relativeTimestamp(event.receivedAt, now, timezone);
  const propsStr = formatProperties(event.properties);

  if (propsStr) {
    return `- ${event.name} (${timestamp}) — ${propsStr}`;
  }
  return `- ${event.name} (${timestamp})`;
}

/**
 * Builds the "Recent activity" section string to be injected into the dynamic
 * user prompt.
 *
 * - Returns empty string when `events` is empty → caller omits the section entirely.
 * - Applies per-event token budget (rough char/4 estimate) with a hard floor of 3 lines.
 * - Input events must already be sorted most-recent-first (as returned by Prisma orderBy
 *   receivedAt DESC).
 * - Caps at MAX_EVENTS (20) regardless of input length.
 */
export function formatRecentActivitySection(
  events: RecentEvent[],
  options: FormatRecentActivityOptions,
): string {
  if (events.length === 0) return '';

  const maxTokens = options.maxTokens ?? 600;
  const charBudget = maxTokens * 4;

  // Cap at MAX_EVENTS
  const capped = events.slice(0, MAX_EVENTS);

  const lines: string[] = [];
  let charCount = 0;

  for (let i = 0; i < capped.length; i++) {
    const event = capped[i];
    if (!event) continue;
    const line = formatEventLine(event, options.now, options.projectTimezone);
    const lineChars = line.length + 1; // +1 for newline

    // Always include the first HARD_FLOOR events even if over budget
    if (i < HARD_FLOOR || charCount + lineChars <= charBudget) {
      lines.push(line);
      charCount += lineChars;
    } else {
      // Budget exceeded beyond the hard floor — stop
      break;
    }
  }

  if (lines.length === 0) return '';

  return `Recent activity:\n${lines.join('\n')}`;
}
