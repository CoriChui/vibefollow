// forbidden: new Date(string) per CLAUDE.md
import { DateTime } from 'luxon';

export { nowUtc, parseInZone, toClientZone, addHours, within } from '@ai-revenue-manager/shared';

export function formatInClientZone(dt: DateTime, zone: string, fmt = 'yyyy-MM-dd HH:mm'): string {
  return dt.setZone(zone).toFormat(fmt);
}

/** Returns today's date formatted as "Tuesday · 14 May 2026" (or similar). */
export function formatDateLong(): string {
  return DateTime.now().toFormat('cccc · d LLLL yyyy');
}
