/**
 * Unit tests for formatRecentActivitySection and helpers.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * Feature: 08-custom-events-draft-context
 */

import {
  formatRecentActivitySection,
  formatProperties,
  relativeTimestamp,
  type RecentEvent,
} from './format-recent-activity.js';

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Build a RecentEvent at a fixed number of milliseconds before `now`. */
function eventAt(
  name: string,
  msBefore: number,
  now: Date,
  props: Record<string, unknown> = {},
): RecentEvent {
  return {
    name,
    properties: props,
    receivedAt: new Date(now.getTime() - msBefore),
  };
}

const NOW = new Date('2026-05-01T12:00:00Z');
const TZ = 'UTC';

// ── relativeTimestamp ─────────────────────────────────────────────────────────

describe('relativeTimestamp', () => {
  it('30 min ago → "30 min ago"', () => {
    const event = new Date(NOW.getTime() - 30 * 60 * 1000);
    expect(relativeTimestamp(event, NOW, TZ)).toBe('30 min ago');
  });

  it('5 hours ago → "5 hours ago"', () => {
    const event = new Date(NOW.getTime() - 5 * 60 * 60 * 1000);
    expect(relativeTimestamp(event, NOW, TZ)).toBe('5 hours ago');
  });

  it('exactly 1 day ago → "yesterday"', () => {
    const event = new Date(NOW.getTime() - 25 * 60 * 60 * 1000); // 25h ago > 24h
    expect(relativeTimestamp(event, NOW, TZ)).toBe('yesterday');
  });

  it('5 days ago → "5 days ago"', () => {
    const event = new Date(NOW.getTime() - 5 * 24 * 60 * 60 * 1000);
    expect(relativeTimestamp(event, NOW, TZ)).toBe('5 days ago');
  });

  it('14 days ago → "2 weeks ago"', () => {
    const event = new Date(NOW.getTime() - 14 * 24 * 60 * 60 * 1000);
    expect(relativeTimestamp(event, NOW, TZ)).toBe('2 weeks ago');
  });

  it('less than 1 min ago → "1 min ago" (floor at 1)', () => {
    const event = new Date(NOW.getTime() - 30 * 1000); // 30s
    expect(relativeTimestamp(event, NOW, TZ)).toBe('1 min ago');
  });
});

// ── formatProperties ──────────────────────────────────────────────────────────

describe('formatProperties', () => {
  it('empty properties → empty string', () => {
    expect(formatProperties({})).toBe('');
  });

  it('simple key-value pairs → rendered as key: "value"', () => {
    const result = formatProperties({ plan: 'trial', count: 14 });
    expect(result).toContain('plan: "trial"');
    expect(result).toContain('count: "14"');
  });

  it('single long value → truncated at 60 chars with ...', () => {
    const longVal = 'x'.repeat(70);
    const result = formatProperties({ key: longVal });
    // value part is truncated: first 57 chars + '...'
    expect(result).toContain('...');
    // The value portion should be max 57 + 3 = 60 chars
    const valueMatch = result.match(/key: "([^"]+)"/);
    expect(valueMatch).toBeTruthy();
    expect(valueMatch![1].length).toBeLessThanOrEqual(60);
  });

  it('massive 10kB properties object → truncated to ~80 chars with …', () => {
    const bigProps: Record<string, unknown> = {};
    for (let i = 0; i < 50; i++) {
      bigProps[`key${i}`] = 'value'.repeat(20);
    }
    const result = formatProperties(bigProps);
    // Should be truncated with ellipsis
    expect(result.endsWith('…')).toBe(true);
    // Should not exceed 80 chars (77 + 3-byte ellipsis = 80 bytes, but string length ~80)
    expect(result.length).toBeLessThanOrEqual(82); // slight slack for multibyte
  });
});

// ── formatRecentActivitySection ───────────────────────────────────────────────

describe('formatRecentActivitySection', () => {
  const opts = { now: NOW, projectTimezone: TZ };

  // (a) Zero events → returns empty string
  it('(a) zero events → empty string', () => {
    const result = formatRecentActivitySection([], opts);
    expect(result).toBe('');
  });

  // (b) 5 events → 5 lines, most-recent-first
  it('(b) 5 events → 5 lines present in output', () => {
    const events: RecentEvent[] = [
      eventAt('event_1', 10 * 60 * 1000, NOW), // 10 min ago
      eventAt('event_2', 2 * 60 * 60 * 1000, NOW), // 2 hours ago
      eventAt('event_3', 25 * 60 * 60 * 1000, NOW), // yesterday
      eventAt('event_4', 3 * 24 * 60 * 60 * 1000, NOW), // 3 days ago
      eventAt('event_5', 7 * 24 * 60 * 60 * 1000, NOW), // 7 days ago
    ];
    const result = formatRecentActivitySection(events, opts);
    expect(result).toContain('Recent activity:');
    const lines = result.split('\n').filter((l) => l.startsWith('-'));
    expect(lines).toHaveLength(5);
    // Ordering: most recent first
    expect(lines[0]).toContain('event_1');
    expect(lines[4]).toContain('event_5');
  });

  // (c) 30 events → only top 20 included (MAX_EVENTS cap)
  it('(c) 30 events → only 20 lines included', () => {
    const events: RecentEvent[] = Array.from({ length: 30 }, (_, i) =>
      eventAt(`event_${i + 1}`, (i + 1) * 60 * 1000, NOW),
    );
    const result = formatRecentActivitySection(events, opts);
    const lines = result.split('\n').filter((l) => l.startsWith('-'));
    expect(lines).toHaveLength(20);
  });

  // (d) One event with massive properties → truncated to ~80 chars with …
  it('(d) event with 10kB properties → properties truncated in output', () => {
    const bigProps: Record<string, unknown> = {};
    for (let i = 0; i < 100; i++) {
      bigProps[`k${i}`] = 'v'.repeat(100);
    }
    const events: RecentEvent[] = [eventAt('big_event', 60 * 1000, NOW, bigProps)];
    const result = formatRecentActivitySection(events, opts);
    expect(result).toContain('big_event');
    // The properties portion in the line should end with … (truncation applied)
    const line = result.split('\n').find((l) => l.includes('big_event'));
    expect(line).toBeTruthy();
    expect(line).toContain('…');
  });

  // Token cap: 25 events with verbose properties exceeding 600-token (2400-char) budget
  it('token cap: 25 verbose events → fewer than 25 lines due to budget', () => {
    const verboseProps = { description: 'x'.repeat(60), category: 'y'.repeat(60) };
    const events: RecentEvent[] = Array.from({ length: 25 }, (_, i) =>
      eventAt(`verbose_event_${i}`, (i + 1) * 60 * 1000, NOW, verboseProps),
    );
    // With 25 events × ~120 chars/line ≈ 3000 chars > 2400-char budget
    // The cap should kick in; hard floor is 3, so between 3 and 24 lines
    const result = formatRecentActivitySection(events, { ...opts, maxTokens: 600 });
    const lines = result.split('\n').filter((l) => l.startsWith('-'));
    expect(lines.length).toBeLessThan(25);
    expect(lines.length).toBeGreaterThanOrEqual(3);
  });

  // Hard floor: 3 events each with 5kB properties → at least 3 lines emitted
  it('hard floor: 3 large events exceed budget but at least 3 lines emitted', () => {
    const bigProps: Record<string, unknown> = { data: 'z'.repeat(5000) };
    const events: RecentEvent[] = [
      eventAt('event_a', 1 * 60 * 1000, NOW, bigProps),
      eventAt('event_b', 2 * 60 * 1000, NOW, bigProps),
      eventAt('event_c', 3 * 60 * 1000, NOW, bigProps),
    ];
    const result = formatRecentActivitySection(events, { ...opts, maxTokens: 600 });
    const lines = result.split('\n').filter((l) => l.startsWith('-'));
    // Hard floor: must emit at least 3 even though they're large
    expect(lines.length).toBeGreaterThanOrEqual(3);
  });

  // Section header present only when events exist
  it('section contains "Recent activity:" header when events present', () => {
    const events: RecentEvent[] = [eventAt('login', 60 * 1000, NOW)];
    const result = formatRecentActivitySection(events, opts);
    expect(result.startsWith('Recent activity:')).toBe(true);
  });
});

// ── Integration: buildAssistantUserPrompt with recent events ─────────────────

import { buildAssistantUserPrompt } from './build-user-prompt.js';

describe('buildAssistantUserPrompt — recent events integration', () => {
  const baseCtx = {
    lifecycle: 'onboarding' as const,
    trait_summary: 'engineer, signed up via Google',
    key_actions_done: 2,
    days_since_signup: 5,
    trigger_rule: 'welcome' as const,
    rag_chunks: [],
    project_timezone: 'UTC',
  };

  it('with events → prompt contains "Recent activity:" section', () => {
    const events: RecentEvent[] = [
      eventAt('dashboard_created', 60 * 60 * 1000, NOW, { name: 'Q4 Pipeline' }),
    ];
    const prompt = buildAssistantUserPrompt({ ...baseCtx, recent_events: events });
    expect(prompt).toContain('Recent activity:');
    expect(prompt).toContain('dashboard_created');
  });

  it('with zero events → prompt does NOT contain "Recent activity:" section', () => {
    const prompt = buildAssistantUserPrompt({ ...baseCtx, recent_events: [] });
    expect(prompt).not.toContain('Recent activity:');
  });

  it('with undefined events → prompt does NOT contain "Recent activity:" section', () => {
    const prompt = buildAssistantUserPrompt({ ...baseCtx, recent_events: undefined });
    expect(prompt).not.toContain('Recent activity:');
  });

  it('with events → section appears between User context and Relevant knowledge base sections', () => {
    const events: RecentEvent[] = [eventAt('login', 30 * 60 * 1000, NOW)];
    const prompt = buildAssistantUserPrompt({ ...baseCtx, recent_events: events });
    const userCtxPos = prompt.indexOf('## User context');
    const recentActivityPos = prompt.indexOf('Recent activity:');
    const kbExcerptsPos = prompt.indexOf('## Relevant knowledge base excerpts');
    expect(userCtxPos).toBeLessThan(recentActivityPos);
    expect(recentActivityPos).toBeLessThan(kbExcerptsPos);
  });
});
