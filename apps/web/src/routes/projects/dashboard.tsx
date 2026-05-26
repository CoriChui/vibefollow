// Dashboard route — chat-first, AI-as-operator layout (rewrite 2026-05-21).
//
// The page is now a *conversation*, not a CRUD report:
//   • The hero voice card stays large — voice is the product, the
//     positioning is AI-first, so the hero deserves the space.
//   • The right rail (AICopilotPane) is the AI's voice — one primary
//     advisory line + secondary nudges + a glance at the last reply.
//     It replaces the prior triplet of duplicate stat tiles.
//   • The hero headline TALKS BACK — when a new activity moment
//     lands (a draft created, a reply tone-classified), the hero h2
//     swaps from "Voice me a campaign." to a one-line narration of
//     that event for ~5s before fading back.
//   • Below the fold: a slim 7-day sparkline strip + a single
//     chronological ActivityFeed that folds the prior three sections
//     (Pending drafts / Recent replies / What the AI flagged) into
//     one "what the AI is doing" narrative.
//   • The TRY pill rotates through audience-aware prompts when we
//     know the founder has populated audiences ("I see N users in
//     '<name>' — voice a campaign?"), falling back to static prompts.
//
// All composition is client-side — no new endpoints. Independent
// fetches still gate per-section so one failure does not blank the
// rest of the page.
import { useEffect, useMemo, useRef, useState } from 'react';
import { DateTime } from 'luxon';
import { useChatContext } from '@/lib/chat-context';
import { useAuth } from '@/lib/auth-context';
import { listDrafts, type Draft } from '@/lib/drafts-client';
import { listReplies, type Reply } from '@/lib/replies-client';
import { listInsights, type Insight } from '@/lib/insights-client';
import { listAudiences, type Audience } from '@/lib/api/audiences';
import { get as getEmailDomain, type EmailDomain } from '@/lib/email-domain-client';
import { readCache, writeCache } from '@/lib/route-cache';
import { ConciergeBanner } from '@/components/dashboard/concierge-banner';
import { HeroVoiceCard } from '@/components/dashboard/hero-voice-card';
// Hidden post-2026-05-25 — see the render-site comment near the bottom.
// import { AICopilotPane } from '@/components/dashboard/ai-copilot-pane';
import { SparklineStrip } from '@/components/dashboard/sparkline-strip';
import { QueueGlanceStrip } from '@/components/dashboard/queue-glance-strip';
import { ActivityFeed } from '@/components/dashboard/activity-feed';
import { AnalyticsOverlay } from '@/components/dashboard/analytics-overlay';
import { FirstMomentBanner } from '@/components/dashboard/first-moment-banner';
import { useFirstMomentCelebration } from '@/hooks/useFirstMomentCelebration';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';
// Fetch caps for the sparkline/feed/copilot composition. Large enough
// to cover an active week without paging; not so large that a long-
// running account melts the dashboard request.
const DRAFTS_LIMIT = 60;
const REPLIES_LIMIT = 60;

function buildPromptList(audiences: Audience[]): readonly string[] {
  // Pick up to 3 populated audiences (largest first) and frame each
  // as a voice-campaign suggestion. Anything below 1 user is noise
  // (and would read awkwardly: "I see 0 users …").
  const populated = audiences
    .filter((a) => typeof a.cachedCount === 'number' && (a.cachedCount ?? 0) > 0)
    .sort((a, b) => (b.cachedCount ?? 0) - (a.cachedCount ?? 0))
    .slice(0, 3);
  if (populated.length === 0) return [];
  return populated.map(
    (a) => `I see ${a.cachedCount} users in "${a.name}". Voice a campaign for them?`,
  );
}

function narrationFromItem(item: NarrationCandidate): string | null {
  if (item.kind === 'draft') {
    if (item.draft.status === 'pending') {
      return item.draft.subject
        ? `Just drafted "${item.draft.subject}". Awaiting your review.`
        : 'Just drafted a new email. Awaiting your review.';
    }
    if (item.draft.status === 'auto_sent') {
      return item.draft.subject
        ? `Sent "${item.draft.subject}" on autopilot.`
        : 'Auto-sent a draft.';
    }
    return null;
  }
  if (item.kind === 'reply') {
    const r = item.reply;
    const tone = r.tone === 'positive' ? 'positive' : r.tone === 'negative' ? 'negative' : null;
    return tone ? `Reply from ${r.fromEmail} — ${tone}.` : `Reply from ${r.fromEmail}.`;
  }
  return null;
}

type NarrationCandidate =
  | { kind: 'draft'; draft: Draft; at: number }
  | { kind: 'reply'; reply: Reply; at: number };

export function Dashboard() {
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  const [, setChatContext] = useChatContext();
  const { concierge } = useAuth();
  const conciergeForProject = projectId
    ? (concierge.find((c) => c.projectId === projectId) ?? null)
    : null;

  // Stale-while-revalidate (founder UX 2026-05-25): seed every list
  // from the route cache so navigating away from Home and back never
  // blanks the page while the fetch lands. The fetch still runs on
  // mount; results are written back to the cache + state.
  const cacheKey = `dashboard.${projectId ?? 'none'}`;
  const [drafts, setDrafts] = useState<Draft[]>(
    () => readCache<Draft[]>(`${cacheKey}.drafts`) ?? [],
  );
  const [replies, setReplies] = useState<Reply[]>(
    () => readCache<Reply[]>(`${cacheKey}.replies`) ?? [],
  );
  const [insights, setInsights] = useState<Insight[]>(
    () => readCache<Insight[]>(`${cacheKey}.insights`) ?? [],
  );
  const [audiences, setAudiences] = useState<Audience[]>(
    () => readCache<Audience[]>(`${cacheKey}.audiences`) ?? [],
  );
  const [emailDomain, setEmailDomain] = useState<EmailDomain | null>(
    () => readCache<EmailDomain | null>(`${cacheKey}.emailDomain`) ?? null,
  );
  // `loading` flips false the first time any of the cached arrays is
  // non-empty (cache hit) so the page can render immediately.
  const [loading, setLoading] = useState(() => readCache<Draft[]>(`${cacheKey}.drafts`) === null);
  // Concierge banner needs a stricter signal than `loading` — even with
  // SWR cached drafts/sends, the EmailDomain + conciergeState arrive
  // asynchronously, so the banner could paint a "3 of 4" checklist
  // before the fourth milestone flips. `firstFetchPending` stays true
  // until the post-mount fetch resolves regardless of cache state.
  const [firstFetchPending, setFirstFetchPending] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [analyticsOpen, setAnalyticsOpen] = useState(false);

  // Narration state — the latest "the AI just did X" moment pushed
  // into the hero headline. Re-keyed each time so identical narrations
  // can repeat without React optimising out the prop change.
  const [narration, setNarration] = useState<{ message: string; key: number } | null>(null);
  // Track which event IDs we've already narrated so a refetch doesn't
  // re-trigger the headline for stale data.
  const narratedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setChatContext({ kind: 'queue' });
    return () => setChatContext({ kind: 'none' });
  }, [setChatContext]);

  useEffect(() => {
    if (!projectId) {
      setError('No active project selected. Go to Projects and select one.');
      setLoading(false);
      return;
    }
    let cancelled = false;
    // Only flip the page-level loading flag when the cache is cold —
    // otherwise the SWR fast-paint we just rendered would be replaced
    // by the ActivityFeed skeleton for a frame, blanking sections that
    // already had data. Subsequent fetches are background work.
    const cacheCold = readCache<Draft[]>(`${cacheKey}.drafts`) === null;
    if (cacheCold) {
      setLoading(true);
    }
    setError(null);

    void Promise.allSettled([
      listDrafts(projectId, { limit: DRAFTS_LIMIT }),
      listReplies(projectId, { limit: REPLIES_LIMIT }),
      listInsights(projectId),
      listAudiences(projectId),
      // Concierge checklist needs DKIM state — fetched here so the banner
      // ticks the "verify sending domain" step in real time. Null on
      // "no domain row yet" or fetch failure; both treated as unverified.
      getEmailDomain(projectId),
    ]).then(([draftsRes, repliesRes, insightsRes, audiencesRes, domainRes]) => {
      if (cancelled) return;
      if (draftsRes.status === 'fulfilled') {
        setDrafts(draftsRes.value.data);
        writeCache(`${cacheKey}.drafts`, draftsRes.value.data);
      }
      if (repliesRes.status === 'fulfilled') {
        setReplies(repliesRes.value.data);
        writeCache(`${cacheKey}.replies`, repliesRes.value.data);
      }
      if (insightsRes.status === 'fulfilled') {
        setInsights(insightsRes.value);
        writeCache(`${cacheKey}.insights`, insightsRes.value);
      }
      if (audiencesRes.status === 'fulfilled') {
        setAudiences(audiencesRes.value);
        writeCache(`${cacheKey}.audiences`, audiencesRes.value);
      }
      if (domainRes.status === 'fulfilled') {
        setEmailDomain(domainRes.value);
        writeCache(`${cacheKey}.emailDomain`, domainRes.value);
      }
      setLoading(false);
      setFirstFetchPending(false);
    });

    return () => {
      cancelled = true;
    };
  }, [projectId]);

  // ── Narration: watch the most recent draft/reply and announce it ──
  useEffect(() => {
    const candidates: NarrationCandidate[] = [
      ...drafts.map((d) => ({
        kind: 'draft' as const,
        draft: d,
        at: new Date(d.sentAt ?? d.createdAt).getTime(),
      })),
      ...replies.map((r) => ({
        kind: 'reply' as const,
        reply: r,
        at: new Date(r.receivedAt).getTime(),
      })),
    ].sort((a, b) => b.at - a.at);
    if (candidates.length === 0) return;
    const top = candidates[0];
    const id = top.kind === 'draft' ? top.draft.id : top.reply.id;
    if (narratedRef.current.has(id)) return;
    const message = narrationFromItem(top);
    if (!message) return;
    // Only narrate items from the last hour so a stale top item doesn't
    // greet the founder on every page load.
    if (Date.now() - top.at > 60 * 60 * 1000) {
      narratedRef.current.add(id);
      return;
    }
    narratedRef.current.add(id);
    setNarration({ message, key: top.at });
  }, [drafts, replies]);

  const dataAwarePrompts = useMemo(() => buildPromptList(audiences), [audiences]);

  // Sends series = drafts that have a non-null sentAt (auto_sent or
  // approved-and-sent). Cheaper than another fetch.
  const sends = useMemo(() => drafts.filter((d) => d.sentAt), [drafts]);

  // First-time milestones — derived from already-fetched data. The
  // hook tracks per-project dismissal in localStorage so each
  // founder sees each milestone exactly once.
  const celebration = useFirstMomentCelebration({
    projectId,
    hasDraft: drafts.length > 0,
    hasSend: sends.length > 0,
    hasReply: replies.length > 0,
    hasPositiveReply: replies.some((r) => r.tone === 'positive'),
  });

  // Greeting — small founder-aware touch at the top.
  const greeting = useMemo(() => {
    const hour = DateTime.local().hour;
    if (hour < 12) return 'Good morning.';
    if (hour < 18) return 'Good afternoon.';
    return 'Good evening.';
  }, []);

  // The ConciergeBanner reads its dismissed flag once on mount via useState
  // initialiser, so flipping the localStorage key alone doesn't bring it
  // back. We force-remount via a key when the founder clicks "Show
  // onboarding tips" below. The conciergeBannerVisible flag is recomputed
  // on every render (just a localStorage read), so the "Show" link
  // disappears once the banner is back.
  const [conciergeBannerKey, setConciergeBannerKey] = useState(0);
  const conciergeBannerDismissed =
    projectId !== null &&
    (() => {
      try {
        return localStorage.getItem(`arm.concierge.banner.dismissed.${projectId}`) === 'true';
      } catch {
        return false;
      }
    })();
  function reShowConciergeBanner(): void {
    if (!projectId) return;
    try {
      localStorage.removeItem(`arm.concierge.banner.dismissed.${projectId}`);
    } catch {
      // Storage unavailable — nothing to do; the link click is harmless.
    }
    setConciergeBannerKey((k) => k + 1);
  }

  return (
    // Single-column post-2026-05-25: the right-rail AICopilotPane is
    // hidden by founder request (UX/positioning needs more thought —
    // "можно это куда-то спрятать пока"). The pane and its data
    // sources stay in place so re-enabling is a one-line change.
    // Outer spacing tightened 2026-05-25 so the four top sections
    // (checklist banner → stats → queue glance → hero) fit one
    // typical-laptop viewport height without scroll. Was
    // `py-6 px-4 md:py-10 md:px-8 lg:px-10` with `gap-6 lg:gap-8`.
    <div className="py-4 px-4 md:py-6 md:px-8 lg:px-10 flex flex-col gap-4">
      <div className="flex-1 min-w-0 space-y-4">
        {projectId && (
          <ConciergeBanner
            key={conciergeBannerKey}
            projectId={projectId}
            conciergeState={conciergeForProject}
            domainVerified={emailDomain?.dkimVerified ?? null}
            hasDraft={drafts.length > 0}
            hasSend={sends.length > 0}
            dataLoading={firstFetchPending}
          />
        )}

        {/* First-time celebration banner — surfaces once per
            founder per milestone (draft / send / reply / positive
            reply). The hook returns null after the founder dismisses
            so this slot is empty in steady state. */}
        <FirstMomentBanner celebration={celebration.active} onDismiss={celebration.dismiss} />

        {/* Stats-first layout (2026-05-25): founders scan stats →
            queue → then voice. Hero used to dominate; it's now content-
            sized below the strips so the eye lands on numbers first.
            The "Show onboarding tips" link only appears when the
            ConciergeBanner has been dismissed — it's the discovery
            path for founders who closed it earlier and want it back. */}
        <div className="flex items-center justify-between gap-3 font-mono text-[11px] uppercase tracking-[0.22em] text-charcoal-soft">
          <span>{greeting}</span>
          {conciergeBannerDismissed && (
            <button
              type="button"
              onClick={reShowConciergeBanner}
              className="font-mono text-[10px] uppercase tracking-[0.22em] text-charcoal-soft hover:text-charcoal transition-colors"
              data-testid="concierge-banner-show"
            >
              Show onboarding tips →
            </button>
          )}
        </div>

        <SparklineStrip
          drafts={drafts}
          sends={sends}
          replies={replies}
          onOpen={() => setAnalyticsOpen(true)}
        />

        <QueueGlanceStrip drafts={drafts} />

        <HeroVoiceCard
          projectId={projectId ?? undefined}
          prompts={dataAwarePrompts}
          narration={narration}
        />

        {error && (
          <p className="text-sm text-rust" role="alert">
            {error}
          </p>
        )}

        <ActivityFeed drafts={drafts} replies={replies} insights={insights} loading={loading} />
      </div>

      {/* AICopilotPane is hidden post-2026-05-25 founder feedback; the
          surface itself stays mounted in code so the data plumbing and
          backend insight job keep running. Re-enable by uncommenting:
          {projectId && <AICopilotPane projectId={projectId} />} */}

      {/* Analytics overlay — portal'd by Radix; mounted unconditionally
          so the open/close transition runs both ways. */}
      <AnalyticsOverlay open={analyticsOpen} onOpenChange={setAnalyticsOpen} />
    </div>
  );
}
