// forbidden: new Date(string) per CLAUDE.md
import { DateTime } from 'luxon';

export { nowUtc, parseInZone, toClientZone, addHours, within } from '@ai-revenue-manager/shared';

export function formatInClientZone(dt: DateTime, zone: string, fmt = 'yyyy-MM-dd HH:mm'): string {
  return dt.setZone(zone).toFormat(fmt);
}
