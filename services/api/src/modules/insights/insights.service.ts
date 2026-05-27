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

/** Built-in deterministic insight kinds — the LLM may propose
 *  additional free-form kebab-case slugs that flow through unchanged
 *  alongside these. */
export type InsightKind =
  | 'drafts_bouncing'
  | 'dkim_blocking'
  | 'rules_no_matches'
  | 'bounce_throttle'
  | 'complaint_throttle'
  | (string & {});
export type InsightSeverity = 'urgent' | 'recommendation' | 'observation';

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

  /**
   * Returns all currently-applicable insights for a project.
   *
   * Two layers:
   *   1. Deterministic signals (DKIM, bouncing drafts, dead rules)
   *      — computed on read, always fresh.
   *   2. AI-narrated insights — persisted by the hourly narration
   *      job (`InsightsNarrationService`), read here, filtered by
   *      `expires_at > now()`. The LLM is forbidden from proposing
   *      duplicates of the deterministic kinds (system prompt
   *      enforced), but we de-dupe by kind as a belt-and-braces
   *      guarantee.
   *
   * Order: urgent first, then by severity weight, then deterministic
   * before LLM-narrated within the same severity so operational
   * alerts stay anchored at the top.
   */
  async forProject(projectId: string): Promise<Insight[]> {
    const [deterministic, narrated] = await Promise.all([
      this.computeDeterministic(projectId),
      this.fetchNarratedInsights(projectId),
    ]);

    const deterministicKinds = new Set(deterministic.map((i) => i.kind));
    const merged: Insight[] = [...deterministic];
    for (const ai of narrated) {
      if (deterministicKinds.has(ai.kind)) continue;
      merged.push(ai);
    }

    return merged.sort(compareInsightSeverity);
  }

  /**
   * Just the deterministic layer. Exposed so the narration service can
   * feed Haiku an explicit "topics already shown to the founder" list,
   * which is more reliable than asking the LLM to remember category
   * names from the system prompt.
   */
  async computeDeterministic(projectId: string): Promise<Insight[]> {
    const generatedAt = DateTime.utc().toISO();
    const [bouncing, dkimBlocking, silentRules, throttled] = await Promise.all([
      this.checkDraftsBouncing(projectId),
      this.checkDkimBlocking(projectId),
      this.checkRulesWithNoMatches(projectId),
      this.checkBounceOrComplaintThrottle(projectId),
    ]);
    const insights: Insight[] = [];
    if (bouncing) insights.push({ ...bouncing, generatedAt });
    if (dkimBlocking) insights.push({ ...dkimBlocking, generatedAt });
    if (silentRules) insights.push({ ...silentRules, generatedAt });
    if (throttled) insights.push({ ...throttled, generatedAt });
    return insights;
  }

  /**
   * Signal: project's trailing-24h bounce or complaint rate has crossed
   * a reputation-protection threshold. The deadline-cron already throttles
   * (halve at 5%/0.05%, pause at 8%/0.1%) — this insight surfaces the
   * decision to the founder so they know WHY auto-send slowed or stopped,
   * not just THAT it did.
   */
  private async checkBounceOrComplaintThrottle(
    projectId: string,
  ): Promise<Omit<Insight, 'generatedAt'> | null> {
    const windowStart = new Date(Date.now() - 86_400_000);
    const rows = await this.prisma.$queryRaw<
      Array<{ total: bigint; bounced: bigint; complained: bigint }>
    >`
      SELECT
        count(*)::bigint AS total,
        count(*) FILTER (WHERE status = 'bounced')::bigint AS bounced,
        count(*) FILTER (WHERE status = 'complained')::bigint AS complained
      FROM email_send_logs
      WHERE project_id = ${projectId}::uuid
        AND sent_at >= ${windowStart}
    `;
    const row = rows[0] ?? { total: 0n, bounced: 0n, complained: 0n };
    const total = Number(row.total);
    // Same sample-size floor as the throttle itself — noise below 50.
    if (total < 50) return null;

    const bounceRate = Number(row.bounced) / total;
    const complaintRate = Number(row.complained) / total;
    if (bounceRate <= 0.05 && complaintRate <= 0.0005) return null;

    // Mirror throttle/health-check.ts thresholds: pause at 8% bounce
    // OR 0.08% complaint (margin under Postmark's 0.1% suspension).
    const isPause = bounceRate > 0.08 || complaintRate > 0.0008;
    const which = bounceRate > complaintRate * 100 ? 'bounce' : 'complaint';
    const pct =
      which === 'bounce'
        ? `${(bounceRate * 100).toFixed(2)}%`
        : `${(complaintRate * 100).toFixed(3)}%`;

    return {
      id: `${projectId}:${which}_throttle`,
      kind: which === 'bounce' ? 'bounce_throttle' : 'complaint_throttle',
      severity: 'urgent',
      title: isPause
        ? `Autopilot paused — ${which} rate ${pct} (last 24h)`
        : `Autopilot throttled — ${which} rate ${pct} (last 24h)`,
      body: isPause
        ? `Postmark suspends senders above 10% bounce or 0.1% complaint. We've hit our internal pause threshold; sending will resume automatically once the trailing-24h rate drops below the cap. Open the queue to skip risky recipients first.`
        : `We've halved the per-hour send budget to protect your sender reputation. Sending resumes at full rate once the trailing-24h ${which} rate drops below the halve threshold.`,
      action: { kind: 'route', label: 'Open queue', route: '/projects/queue' },
    };
  }

  private async fetchNarratedInsights(projectId: string): Promise<Insight[]> {
    const now = new Date();
    const rows = await this.prisma.generatedInsight.findMany({
      where: { projectId, expiresAt: { gt: now } },
      orderBy: { generatedAt: 'desc' },
    });
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      severity: row.severity as InsightSeverity,
      title: row.title,
      body: row.body,
      action: this.parseAction(row.actionJson),
      generatedAt: row.generatedAt.toISOString(),
    }));
  }

  private parseAction(raw: unknown): InsightAction | null {
    if (!raw || typeof raw !== 'object') return null;
    const obj = raw as Record<string, unknown>;
    if (typeof obj.label !== 'string') return null;
    if (typeof obj.route === 'string') {
      return { kind: 'route', label: obj.label, route: obj.route };
    }
    if (typeof obj.prompt === 'string') {
      return { kind: 'chat', label: obj.label, prompt: obj.prompt };
    }
    return null;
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
      // Step 3 of the onboarding wizard hosts the Domain → DNS →
      // Trial sub-router; there is no standalone /onboarding/dns
      // route. The DNS verification screen is reached via the
      // email-domain step.
      action: { kind: 'route', label: 'Check DNS', route: '/onboarding/email-domain' },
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

const SEVERITY_WEIGHT: Record<InsightSeverity, number> = {
  urgent: 0,
  recommendation: 1,
  observation: 2,
};

function compareInsightSeverity(a: Insight, b: Insight): number {
  return (SEVERITY_WEIGHT[a.severity] ?? 99) - (SEVERITY_WEIGHT[b.severity] ?? 99);
}
