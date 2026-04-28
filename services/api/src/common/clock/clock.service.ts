/**
 * ClockService — injectable, deterministic time provider.
 *
 * Production: `nowUtc()` delegates to `DateTime.utc()`.
 * Tests:      call `setSystemTime(fixed)` to freeze the clock to a known instant.
 *             Call `setSystemTime(null)` to revert to the real clock.
 *
 * The override path is guarded by `NODE_ENV !== 'production'` so that a
 * misconfigured test cannot freeze the clock in a live environment.
 */

import { Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';

@Injectable()
export class ClockService {
  private _override: DateTime | null = null;

  /**
   * Returns the current UTC instant as a Luxon DateTime.
   * In tests with `setSystemTime` active, returns the fixed instant.
   */
  nowUtc(): DateTime {
    if (this._override !== null) {
      return this._override;
    }
    return DateTime.utc();
  }

  /**
   * Override the clock for deterministic testing.
   * Pass a fixed `DateTime` to freeze; pass `null` to reset to the real clock.
   *
   * No-op in production (NODE_ENV === 'production') to prevent accidental freeze.
   */
  setSystemTime(t: DateTime | null): void {
    if (process.env['NODE_ENV'] === 'production') {
      // Silently ignore in production — never freeze the clock in a live env.
      return;
    }
    this._override = t;
  }
}
