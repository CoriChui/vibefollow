/**
 * ConciergeStateHelper — computes per-project concierge state for the
 * chat-first onboarding flow (M2). The state machine has three states
 * with these conditions and exits:
 *
 *   pre_event         firstEventReceivedAt IS NULL
 *                     → no banner when the founder has dismissed it
 *                       client-side (localStorage)
 *                     → exits when first event arrives or dismissal lands
 *
 *   first_event_seen  firstEventReceivedAt within last 7 days
 *                     → celebration banner + "Voice your first campaign"
 *                       CTA
 *                     → exits at 7d, on dismissal, or on first voice
 *                       campaign creation
 *
 *   active            all other cases (older first event, no banner)
 *
 * Returned shape is intentionally small so the auth/me handler can
 * include it on every authed page load without bloating the response.
 * Dismissal flags live client-side in localStorage — they're per-
 * founder per-project; the helper only computes the *server-truth*
 * portion (which is whether and when the first event was ingested).
 */

import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';

export type ConciergeState = 'pre_event' | 'first_event_seen' | 'active';

export interface ConciergeProjectState {
  projectId: string;
  state: ConciergeState;
  /** ISO string when the first event arrived; null in `pre_event`. */
  firstEventReceivedAt: string | null;
}

const FIRST_EVENT_SEEN_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class ConciergeStateHelper {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Returns the concierge state for every project the founder owns.
   * Empty array when the founder has no projects yet. The caller can
   * key by `projectId` to look up the currently-active project's
   * banner state.
   *
   * Uses a single SELECT — projects are at most a few rows per founder
   * (PLAN_LIMITS caps projects per tier).
   */
  async listForFounder(founderId: string): Promise<ConciergeProjectState[]> {
    const rows = await this.prisma.project.findMany({
      where: { founderId, status: 'active' },
      select: { id: true, firstEventReceivedAt: true },
    });
    const now = Date.now();
    return rows.map((row) => this.classify(row.id, row.firstEventReceivedAt, now));
  }

  /** Pure classifier — exposed for tests. */
  classify(
    projectId: string,
    firstEventReceivedAt: Date | null,
    now: number = Date.now(),
  ): ConciergeProjectState {
    if (firstEventReceivedAt === null) {
      return { projectId, state: 'pre_event', firstEventReceivedAt: null };
    }
    const age = now - firstEventReceivedAt.getTime();
    if (age >= 0 && age <= FIRST_EVENT_SEEN_WINDOW_MS) {
      return {
        projectId,
        state: 'first_event_seen',
        firstEventReceivedAt: firstEventReceivedAt.toISOString(),
      };
    }
    return {
      projectId,
      state: 'active',
      firstEventReceivedAt: firstEventReceivedAt.toISOString(),
    };
  }
}
