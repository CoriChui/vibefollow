/**
 * InsightsService — surfaces ~3 actionable signals on the dashboard.
 *
 * Computed on read (no DB persistence) so we can ship fast and iterate on
 * which signals are load-bearing before committing to a schema. Dismiss /
 * snooze state lives in the frontend's localStorage, keyed by
 * `${projectId}:${kind}`. Drift between dismiss-in-browser-A and
 * surface-in-browser-B is acceptable for v1 — founders typically run on
 * one machine.
 *
 * Signals (v1):
 *   - drafts_bouncing       : drafts with last_send_failure_code != NULL
 *   - dkim_blocking         : DKIM not verified AND drafts deferred
 *   - rules_no_matches      : enabled trigger rules whose last dry-run
 *                              returned 0, or never dry-ran in 7d
 *
 * Future signals to consider when the founder asks: reply-tone trending
 * negative, audience silent for 14d, missing key events, low-confidence
 * draft escalations stuck in queue.
 */

import { Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';
import { PrismaService } from '../../database/prisma.service.js';

export type InsightKind = 'drafts_bouncing' | 'dkim_blocking' | 'rules_no_matches';
export type InsightSeverity = 'urgent' | 'recommendation';

export interface Insight {
  /** Stable per (project, kind) — used by the frontend localStorage dismiss/snooze. */
  id: string;
  kind: InsightKind;
  severity: InsightSeverity;
  title: string;
  body: string;
  /** Optional action — the dashboard renders a button when set. */
  action: InsightAction | null;
  /** ISO timestamp of when this insight was computed. */
  generatedAt: string;
}

export type InsightAction =
  | { kind: 'route'; label: string; route: string }
  | { kind: 'chat'; label: string; prompt: string };

@Injectable()
export class InsightsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Computes all currently-applicable insights for a project. */
  async forProject(projectId: string): Promise<Insight[]> {
    const generatedAt = DateTime.utc().toISO();
    const insights: Insight[] = [];

    // Run the three signal queries in parallel — small, indexed reads.
    const [bouncing, dkimBlocking, silentRules] = await Promise.all([
      this.checkDraftsBouncing(projectId),
      this.checkDkimBlocking(projectId),
      this.checkRulesWithNoMatches(projectId),
    ]);

    if (bouncing) insights.push({ ...bouncing, generatedAt });
    if (dkimBlocking) insights.push({ ...dkimBlocking, generatedAt });
    if (silentRules) insights.push({ ...silentRules, generatedAt });

    return insights;
  }

  /** Signal: drafts the orchestrator can't deliver because the provider
   *  keeps rejecting them. The compensation path writes the failure code
   *  on each retry, so a non-empty count means the cron is in a fail-loop
   *  on these rows and the founder needs to skip / edit / fix billing. */
  private async checkDraftsBouncing(
    projectId: string,
  ): Promise<Omit<Insight, 'generatedAt'> | null> {
    const count = await this.prisma.draft.count({
      where: {
        projectId,
        status: { in: ['pending', 'approved', 'edited', 'postponed'] },
        lastSendFailureCode: { not: null },
      },
    });
    if (count === 0) return null;
    return {
      id: `${projectId}:drafts_bouncing`,
      kind: 'drafts_bouncing',
      severity: 'urgent',
      title: count === 1 ? '1 draft keeps failing to send' : `${count} drafts keep failing to send`,
      body: 'The email provider is rejecting these recipients (typically inactive addresses or hard bounces). The cron will keep retrying until you skip them or edit the cluster.',
      action: { kind: 'route', label: 'Open queue', route: '/projects/queue' },
    };
  }

  /** Signal: founder verified their domain on Day 1 but DKIM hasn't gone
   *  green yet (DNS still propagating) and the deadline-cron is deferring
   *  pending drafts. Surfaces the gate so the founder knows autopilot is
   *  paused for a fixable reason. */
  private async checkDkimBlocking(projectId: string): Promise<Omit<Insight, 'generatedAt'> | null> {
    const domain = await this.prisma.domain.findUnique({
      where: { projectId },
      select: { dkimVerified: true },
    });
    if (!domain) return null;
    if (domain.dkimVerified) return null;

    const deferred = await this.prisma.draft.count({
      where: {
        projectId,
        status: 'pending',
      },
    });
    if (deferred === 0) return null;

    return {
      id: `${projectId}:dkim_blocking`,
      kind: 'dkim_blocking',
      severity: 'urgent',
      title: `DKIM still verifying — ${deferred} draft${deferred === 1 ? '' : 's'} waiting`,
      body: 'Autopilot is gated until your domain DKIM-verifies. Polling runs every 30 seconds. DNS propagation can take a few hours.',
      action: { kind: 'route', label: 'Check DNS', route: '/onboarding/dns' },
    };
  }

  /** Signal: enabled trigger rules that haven't matched a single user in
   *  the last week. Either the predicate is too narrow, the audience filter
   *  is wrong, or the events that would put users in scope aren't firing.
   *  Surfacing it lets the founder fix or disable the rule rather than
   *  leaving silent automation in place. */
  private async checkRulesWithNoMatches(
    projectId: string,
  ): Promise<Omit<Insight, 'generatedAt'> | null> {
    const sevenDaysAgo = DateTime.utc().minus({ days: 7 }).toJSDate();
    const silentRules = await this.prisma.triggerRuleConfig.count({
      where: {
        projectId,
        enabled: true,
        OR: [
          // Last dry-run within the window but returned 0.
          { lastDryRunAt: { gte: sevenDaysAgo }, lastDryRunCount: 0 },
          // Never dry-ran at all — auto-seeded standard rules start in this
          // state until the founder hits the dry-run button.
          { lastDryRunAt: null },
        ],
      },
    });
    if (silentRules === 0) return null;
    return {
      id: `${projectId}:rules_no_matches`,
      kind: 'rules_no_matches',
      severity: 'recommendation',
      title: `${silentRules} trigger rule${silentRules === 1 ? '' : 's'} matching nobody`,
      body: 'These rules are enabled but haven’t matched any user in the last week. Either the predicate is too narrow, the audience filter is wrong, or the events that would put users in scope aren’t firing.',
      action: { kind: 'route', label: 'Open rules', route: '/projects/settings#trigger-rules' },
    };
  }
}
