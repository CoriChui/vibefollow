// Dashboard route — Mission Control composition (rebuild 2026-06-06).
//
// Layout order (top → bottom):
//   1. Greeting + MoneyLine   — one-liner headline with 7d metrics
//   2. GoLiveStrip            — replaces ConciergeBanner (single next-action bar)
//   3. InsightAlerts          — urgent + recommendation insights only
//   4. PipelineStrip          — per-stage draft counts
//   5. QueuePreview           — top 3 pending drafts (read-only)
//   6. ActivityFeed           — full chronological feed (all insights)
//   7. FirstMomentBanner      — one-time milestone celebrations
//   8. AnalyticsOverlay       — opened from a small link below ActivityFeed
//
// What was removed:
//   - HeroVoiceCard    (voice-first hero, replaced by mission-control layout)
//   - SparklineStrip   (7-day sparklines, superseded by MoneyLine + PipelineStrip)
//   - QueueGlanceStrip (queue snapshot, superseded by QueuePreview)
//   - ConciergeBanner  (onboarding checklist, superseded by GoLiveStrip)
//   - narration state + useEffect (HeroVoiceCard-only feature)
//   - buildPromptList / dataAwarePrompts (HeroVoiceCard-only feature)
//   - useAudiences / audiencesQuery (only fed HeroVoiceCard + dataAwarePrompts)
//   - conciergeBannerKey / reShowConciergeBanner (ConciergeBanner-only)
//   - conciergeBannerDismissed + "Show onboarding tips" link (same)
//   - narratedRef / NarrationCandidate / narrationFromItem (HeroVoiceCard-only)
//
// Note on ConciergeBanner vs GoLiveStrip: GoLiveStrip covers the same four
// milestone steps as ConciergeBanner but as a compact single-action bar.
// The ConciergeBanner also had special handling for the `pre_event` state
// (showing a full checklist before the first event arrives). GoLiveStrip
// handles this via its `connect` step. No functional gap was identified.
//
// All composition is client-side — no new endpoints. Independent fetches
// still gate per-section so one failure does not blank the rest of the page.
import { useEffect, useMemo, useState } from 'react';
import { DateTime } from 'luxon';
import { useChatContext } from '@/lib/chat-context';
import { useAuth } from '@/lib/auth-context';
import type { Draft } from '@/lib/drafts-client';
import type { Reply } from '@/lib/replies-client';
import type { Insight } from '@/lib/insights-client';
import { useDrafts, useDraftCounts } from '@/lib/hooks/drafts';
import { useReplies } from '@/lib/hooks/replies';
import { useInsights } from '@/lib/hooks/insights';
import { useEmailDomain } from '@/lib/hooks/email-domain';
import { useBenchmarks } from '@/lib/hooks/benchmarks';
import { useSendStarterSample } from '@/lib/hooks/starter-emails';
import { useChatLauncher } from '@/lib/chat-launcher';
import { MoneyLine } from '@/components/dashboard/money-line';
import { GoLiveStrip, nextStep } from '@/components/dashboard/go-live-strip';
import { InsightAlert } from '@/components/dashboard/insight-alert';
import { PipelineStrip } from '@/components/dashboard/pipeline-strip';
import { QueuePreview } from '@/components/dashboard/queue-preview';
import { ActivityFeed } from '@/components/dashboard/activity-feed';
import { AnalyticsOverlay } from '@/components/dashboard/analytics-overlay';
import { FirstMomentBanner } from '@/components/dashboard/first-moment-banner';
import { useFirstMomentCelebration } from '@/hooks/useFirstMomentCelebration';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

export function Dashboard() {
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  const [, setChatContext] = useChatContext();
  const { concierge } = useAuth();
  const { submit } = useChatLauncher();
  const conciergeForProject = projectId
    ? (concierge.find((c) => c.projectId === projectId) ?? null)
    : null;

  // TanStack Query data layer. Each hook is gated on projectId.
  const draftsQuery = useDrafts(projectId, { limit: 60, refetchInterval: false });
  const repliesQuery = useReplies(projectId, { limit: 60, refetchInterval: false });
  const insightsQuery = useInsights(projectId);
  const emailDomainQuery = useEmailDomain(projectId);
  const benchmarksQuery = useBenchmarks(projectId, '7d');
  const draftCountsQuery = useDraftCounts(projectId, false);
  const sendSampleMutation = useSendStarterSample(projectId);

  const drafts: Draft[] = draftsQuery.data?.data ?? [];
  const replies: Reply[] = repliesQuery.data?.data ?? [];
  const insights: Insight[] = insightsQuery.data ?? [];
  const emailDomain = emailDomainQuery.data ?? null;
  const benchmarks = benchmarksQuery.data ?? null;
  const draftCounts: Record<string, number> = draftCountsQuery.data ?? {};

  // Page-level skeleton signal — true only while the primary data is pending.
  const loading = projectId !== null && (draftsQuery.isPending || repliesQuery.isPending);

  const error: string | null =
    projectId === null ? 'No active project selected. Go to Projects and select one.' : null;

  const [analyticsOpen, setAnalyticsOpen] = useState(false);

  // GoLiveStrip done-state dismissal — persisted per project in localStorage.
  const goliveDismissedKey = projectId ? `arm.golive.dismissed.${projectId}` : null;
  const [goliveDismissed, setGoliveDismissed] = useState<boolean>(() =>
    goliveDismissedKey !== null ? localStorage.getItem(goliveDismissedKey) === '1' : false,
  );

  useEffect(() => {
    setChatContext({ kind: 'queue' });
    return () => setChatContext({ kind: 'none' });
  }, [setChatContext]);

  // ── Derived values ───────────────────────────────────────────────────────────

  // Sends = drafts with a non-null sentAt.
  const sends = useMemo(() => drafts.filter((d) => d.sentAt), [drafts]);

  // Greeting.
  const greeting = useMemo(() => {
    const hour = DateTime.local().hour;
    if (hour < 12) return 'Good morning.';
    if (hour < 18) return 'Good afternoon.';
    return 'Good evening.';
  }, []);

  // MoneyLine props — sourced from 7-day benchmarks.
  const moneyLineProps = useMemo(
    () => ({
      sent: benchmarks?.sent ?? 0,
      conversions: benchmarks?.conversions ?? 0,
      conversionRate: benchmarks?.conversionRate ?? null,
      // pendingDrafts: `pending` count from the counts endpoint.
      pendingDrafts:
        typeof draftCounts['pending'] === 'number' ? draftCounts['pending'] : drafts.length,
    }),
    [benchmarks, draftCounts, drafts.length],
  );

  // GoLiveStrip milestones — mirrors ConciergeBanner's derivation.
  const milestones = useMemo(
    () => ({
      firstEvent:
        conciergeForProject?.state === 'first_event_seen' ||
        conciergeForProject?.state === 'active',
      domainVerified: emailDomain?.dkimVerified === true,
      firstDraft: drafts.length > 0,
      firstSent: sends.length > 0,
    }),
    [conciergeForProject, emailDomain, drafts.length, sends.length],
  );

  // InsightAlerts — only urgent + recommendation; observations go to ActivityFeed only.
  const alertableInsights = useMemo(
    () => insights.filter((i) => i.severity === 'urgent' || i.severity === 'recommendation'),
    [insights],
  );

  // PipelineStrip counts — maps DraftStatus keys from the counts endpoint.
  // pending        → drafting (AI-generated but not yet reviewed)
  // escalated      → needsReview (AI self-escalated or low-confidence)
  // approved+edited→ sendingSoon (approved but not yet sent by cron)
  // auto_sent      → sent (sent by autopilot)
  // replies count is not in draft counts; use replies length from the list.
  // conversions come from benchmarks.
  const pipelineCounts = useMemo(
    () => ({
      drafting: typeof draftCounts['pending'] === 'number' ? draftCounts['pending'] : 0,
      needsReview: typeof draftCounts['escalated'] === 'number' ? draftCounts['escalated'] : 0,
      sendingSoon:
        (typeof draftCounts['approved'] === 'number' ? draftCounts['approved'] : 0) +
        (typeof draftCounts['edited'] === 'number' ? draftCounts['edited'] : 0),
      sent: typeof draftCounts['auto_sent'] === 'number' ? draftCounts['auto_sent'] : 0,
      replies: replies.length,
      converted: benchmarks?.conversions ?? 0,
    }),
    [draftCounts, replies.length, benchmarks],
  );

  // QueuePreview total — sum of actionable statuses (pending + escalated).
  const queueTotal = useMemo(() => {
    const pending = typeof draftCounts['pending'] === 'number' ? draftCounts['pending'] : 0;
    const escalated = typeof draftCounts['escalated'] === 'number' ? draftCounts['escalated'] : 0;
    return pending + escalated;
  }, [draftCounts]);

  // First-time milestones — one-time celebrations per project.
  const celebration = useFirstMomentCelebration({
    projectId,
    hasDraft: drafts.length > 0,
    hasSend: sends.length > 0,
    hasReply: replies.length > 0,
    hasPositiveReply: replies.some((r) => r.tone === 'positive'),
  });

  return (
    <div className="py-4 px-4 md:py-6 md:px-8 lg:px-10 flex flex-col gap-4">
      <div className="flex-1 min-w-0 space-y-4">
        {/* Greeting + MoneyLine */}
        <div className="space-y-1">
          <p className="font-mono text-[11px] uppercase tracking-[0.22em] text-charcoal-soft">
            {greeting}
          </p>
          <MoneyLine {...moneyLineProps} />
        </div>

        {/* GoLiveStrip — shown until all four milestones are complete, or until dismissed
            when in the done state. */}
        {projectId && (nextStep(milestones) !== 'done' || !goliveDismissed) && (
          <GoLiveStrip
            milestones={milestones}
            onSendSample={() => {
              sendSampleMutation.mutate('welcome');
            }}
            sendingSample={sendSampleMutation.isPending}
            onDismiss={
              nextStep(milestones) === 'done'
                ? () => {
                    if (goliveDismissedKey) {
                      localStorage.setItem(goliveDismissedKey, '1');
                    }
                    setGoliveDismissed(true);
                  }
                : undefined
            }
          />
        )}

        {/* InsightAlerts — urgent + recommendation only */}
        {alertableInsights.map((insight) => (
          <InsightAlert
            key={insight.id}
            insight={insight}
            onChat={(prompt) => {
              void submit(prompt);
            }}
          />
        ))}

        {/* PipelineStrip */}
        <PipelineStrip counts={pipelineCounts} />

        {/* QueuePreview — only actionable (pending + escalated) drafts */}
        <QueuePreview
          drafts={drafts.filter((d) => d.status === 'pending' || d.status === 'escalated')}
          total={queueTotal}
        />

        {error && (
          <p className="text-sm text-rust" role="alert">
            {error}
          </p>
        )}

        {/* ActivityFeed — all insights, full chronological */}
        <ActivityFeed drafts={drafts} replies={replies} insights={insights} loading={loading} />

        {/* Analytics link — demoted from SparklineStrip's inline button */}
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setAnalyticsOpen(true)}
            className="font-mono text-[10px] uppercase tracking-[0.22em] text-charcoal-soft hover:text-charcoal transition-colors"
          >
            How your email is doing →
          </button>
        </div>

        {/* First-time celebration banners */}
        <FirstMomentBanner celebration={celebration.active} onDismiss={celebration.dismiss} />
      </div>

      {/* Analytics overlay — portal'd by Radix; mounted unconditionally
          so the open/close transition runs both ways. */}
      <AnalyticsOverlay open={analyticsOpen} onOpenChange={setAnalyticsOpen} />
    </div>
  );
}
