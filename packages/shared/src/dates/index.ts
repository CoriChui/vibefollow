import { DateTime } from 'luxon';

export function nowUtc(): DateTime {
  return DateTime.utc();
}

export function parseInZone(iso: string, zone: string): DateTime {
  return DateTime.fromISO(iso, { zone });
}

export function toClientZone(dt: DateTime, zone: string): DateTime {
  return dt.setZone(zone);
}

export function addHours(dt: DateTime, hours: number): DateTime {
  return dt.plus({ hours });
}

/**
 * Returns true if `dt` (expressed in `zone`) falls within a quiet window.
 * Handles midnight-spanning windows, e.g., "22:00"–"08:00".
 */
export function within(
  quietStartHHMM: string,
  quietEndHHMM: string,
  dt: DateTime,
  zone: string,
): boolean {
  const local = dt.setZone(zone);
  const [startH, startM] = quietStartHHMM.split(':').map(Number);
  const [endH, endM] = quietEndHHMM.split(':').map(Number);

  const startMinutes = startH * 60 + startM;
  const endMinutes = endH * 60 + endM;
  const nowMinutes = local.hour * 60 + local.minute;

  if (startMinutes <= endMinutes) {
    // Same-day window, e.g., 12:00–14:00
    return nowMinutes >= startMinutes && nowMinutes < endMinutes;
  } else {
    // Midnight-spanning window, e.g., 22:00–08:00
    return nowMinutes >= startMinutes || nowMinutes < endMinutes;
  }
}
