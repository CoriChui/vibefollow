// Dashboard route (R16) — single landing page that composes the four surfaces
// the founder previously had to tab-hop between:
//   (a) headline metric strip   — month-to-date sends / replies / drafts queued
//   (b) draft queue snippet     — top 6 pending drafts + "View all" → /queue
//   (c) inbox snippet           — most recent 6 replies + "View all" → /replies
//   (d) insights block          — placeholder for R19 (hot-case banner)
//
// Each section fetches independently. A failure in one section does NOT block
// the others: per-section error state is rendered inline so the rest of the
// canvas still loads. No new backend endpoints — composition only.
//
// Explicitly out of scope (deferred):
//   • R17 — period-comparison deltas on the metric strip
//   • R18 — day / week / month time-window switch
//   • R19 — real insights endpoint (today: placeholder copy only)
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useChatContext } from '@/lib/chat-context';
import { useAuth } from '@/lib/auth-context';
import { listDrafts, type Draft } from '@/lib/drafts-client';
import { listReplies, type Reply } from '@/lib/replies-client';
import { getMonthlyUsage, type MonthlyUsage } from '@/lib/usage-client';
import { SectionHead } from '@/components/ui/section-head';
import { Eyebrow } from '@/components/ui/eyebrow';
import { EmptyCard } from '@/components/ui/empty-card';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { MetricCard, MetricCardSkeleton } from './analytics';
import { DraftCard } from './queue';
import { InsightsSection } from '@/components/dashboard/insights-section';
import { ConciergeBanner } from '@/components/dashboard/concierge-banner';
import { HeroVoiceCard } from '@/components/dashboard/hero-voice-card';
import { InlineChatCallout } from '@/components/dashboard/inline-chat-callout';
import { PinnedCardsColumn } from '@/components/dashboard/pinned-cards-column';
import { ReplyRow } from './replies';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';
const DRAFTS_SNIPPET_LIMIT = 6;
const REPLIES_SNIPPET_LIMIT = 6;

// ─── Helpers ──────────────────────────────────────────────────────────────────

const safeNum = (n: number | undefined | null) =>
  typeof n === 'number' && Number.isFinite(n) ? n : 0;

// ─── Section: Metric strip ────────────────────────────────────────────────────
// Headline numbers only — NO delta vs prior period (that's R17, deferred).
// The underlying data is month-to-date because the existing usage endpoint
// returns MTD only; labels are explicit about that so the founder is not
// misled into reading them as "today".

interface MetricStripProps {
  loading: boolean;
  error: string | null;
  usage: MonthlyUsage | null;
}

function MetricStrip({ loading, error, usage }: MetricStripProps) {
  // At <md the grid stacks vertically (single column). At sm: and up it
  // returns to the existing 3-column layout. The plan's M2 §5.2 line item
  // "metric strip stacks vertically (currently a 4-col grid at desktop)"
  // refers to the original design; the strip is already 3-col at sm: in
  // production code — we keep the desktop layout intact and only force a
  // single column below the sm breakpoint so the cards stack at 360px.
  if (loading) {
    return (
      <div
        className="grid grid-cols-1 sm:grid-cols-3 gap-4"
        aria-busy="true"
        aria-label="Loading metrics"
      >
        {Array.from({ length: 3 }).map((_, i) => (
          <MetricCardSkeleton key={i} />
        ))}
      </div>
    );
  }
  if (error) {
    return (
      <Card variant="paper" className="p-6">
        <p className="text-sm text-rust" role="alert">
          {error}
        </p>
      </Card>
    );
  }
  if (!usage) {
    return null;
  }
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
      <MetricCard
        label="Sends · MTD"
        value={safeNum(usage.emailsSent).toLocaleString()}
        sub="Emails sent this month"
      />
      <MetricCard
        label="Replies · MTD"
        value={safeNum(usage.repliesReceived).toLocaleString()}
        sub="Customer replies received"
      />
      <MetricCard
        label="Drafts queued · MTD"
        value={safeNum(usage.draftsQueued).toLocaleString()}
        sub="Drafts generated this month"
      />
    </div>
  );
}

// ─── Section: Analytics shortcut (mobile-only) ───────────────────────────────
// The plan's M2 DoD calls for "chart snippets collapse to a single summary
// number + a 'View detail' link to /analytics" on the dashboard. The current
// dashboard has no inline charts (those live on /analytics in full), so on
// mobile we surface a single compact "View detailed analytics" affordance
// below the metric strip. At md+ the link is hidden — the metric strip and
// snippets are already sufficiently scannable on desktop.

function AnalyticsShortcut() {
  return (
    <Link
      to="/projects/analytics"
      className="md:hidden inline-flex items-center justify-between w-full px-4 py-3 rounded-card border-[1.5px] border-line bg-paper hover:bg-cream-warm transition-colors no-underline min-h-11"
      aria-label="View detailed analytics"
    >
      <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-charcoal-soft">
        View detailed analytics
      </span>
      <span aria-hidden="true" className="font-mono text-[14px] text-charcoal">
        →
      </span>
    </Link>
  );
}

// ─── Section: Draft queue snippet ─────────────────────────────────────────────

interface DraftsSnippetProps {
  loading: boolean;
  error: string | null;
  drafts: Draft[];
  onUpdate: (draft: Draft) => void;
}

function DraftsSnippetSkeleton() {
  return (
    <div
      className="border-[1.5px] border-charcoal rounded-card overflow-hidden"
      aria-busy="true"
      aria-label="Loading drafts"
    >
      {Array.from({ length: 4 }).map((_, i) => (
        <div
          key={i}
          className="border-b-[1.5px] border-line last:border-b-0 bg-paper px-5 py-4 space-y-1.5"
        >
          <div className="flex items-start justify-between gap-4">
            <Skeleton className="h-[18px] w-3/5" />
            <Skeleton className="h-[22px] w-16 rounded-pill" />
          </div>
          <Skeleton className="h-[14px] w-full" />
          <Skeleton className="h-[14px] w-4/5" />
        </div>
      ))}
    </div>
  );
}

function DraftsSnippet({ loading, error, drafts, onUpdate }: DraftsSnippetProps) {
  return (
    <section className="space-y-4">
      <div className="flex items-end justify-between gap-4">
        <div>
          <Eyebrow tone="teal" prefix="none" className="mb-2">
            Draft queue
          </Eyebrow>
          <h3 className="font-serif font-bold text-[28px] leading-none tracking-[-0.02em]">
            Pending drafts
          </h3>
        </div>
        <Link
          to="/projects/queue"
          className="font-mono text-[11px] uppercase tracking-[0.18em] text-charcoal-soft hover:text-charcoal no-underline"
          aria-label="View all drafts"
        >
          View all →
        </Link>
      </div>

      {loading && <DraftsSnippetSkeleton />}

      {!loading && error && (
        <Card variant="paper" className="p-6">
          <p className="text-sm text-rust" role="alert">
            {error}
          </p>
        </Card>
      )}

      {!loading && !error && drafts.length === 0 && (
        <EmptyCard
          heading={<>No pending drafts.</>}
          description="When the AI generates new drafts they appear here for review."
        />
      )}

      {!loading && !error && drafts.length > 0 && (
        <div className="border-[1.5px] border-charcoal rounded-card overflow-hidden">
          {drafts.map((draft) => (
            <DraftCard key={draft.id} draft={draft} onUpdate={onUpdate} />
          ))}
        </div>
      )}
    </section>
  );
}

// ─── Section: Inbox snippet ──────────────────────────────────────────────────

interface RepliesSnippetProps {
  loading: boolean;
  error: string | null;
  replies: Reply[];
}

function RepliesSnippetSkeleton() {
  // Skeleton mirrors the live <ReplyRow> grid at md+ (5 cols). The actual
  // <ReplyRow> handles its own responsive collapse at <md inside the row
  // component itself (M2 change), so the skeleton here matches the desktop
  // layout — at narrow widths the row's own padding governs.
  return (
    <div
      className="border-[1.5px] border-charcoal rounded-card overflow-hidden"
      aria-busy="true"
      aria-label="Loading replies"
    >
      {Array.from({ length: 4 }).map((_, i) => (
        <div
          key={i}
          className="hidden md:grid gap-4 px-5 py-4 items-center border-b-[1.5px] border-line last:border-b-0 bg-paper"
          style={{ gridTemplateColumns: '44px 1fr 96px 140px 110px' }}
        >
          <Skeleton className="w-11 h-11 rounded-full" />
          <div className="space-y-1.5 min-w-0">
            <Skeleton className="h-[14px] w-2/3" />
            <Skeleton className="h-[15px] w-4/5" />
          </div>
          <Skeleton className="h-[22px] w-16 rounded-pill" />
          <Skeleton className="h-[22px] w-24 rounded-pill" />
          <Skeleton className="h-[12px] w-20" />
        </div>
      ))}
      {/* Mobile-only skeleton rows — stacked subject + meta */}
      {Array.from({ length: 4 }).map((_, i) => (
        <div
          key={`m-${i}`}
          className="md:hidden flex items-center gap-3 px-4 py-3 border-b-[1.5px] border-line last:border-b-0 bg-paper"
        >
          <Skeleton className="w-10 h-10 rounded-full shrink-0" />
          <div className="space-y-1.5 min-w-0 flex-1">
            <Skeleton className="h-[14px] w-2/3" />
            <Skeleton className="h-[12px] w-4/5" />
          </div>
        </div>
      ))}
    </div>
  );
}

function RepliesSnippet({ loading, error, replies }: RepliesSnippetProps) {
  return (
    <section className="space-y-4">
      <div className="flex items-end justify-between gap-4">
        <div>
          <Eyebrow tone="teal" prefix="none" className="mb-2">
            Inbox
          </Eyebrow>
          <h3 className="font-serif font-bold text-[28px] leading-none tracking-[-0.02em]">
            Recent replies
          </h3>
        </div>
        <Link
          to="/projects/replies"
          className="font-mono text-[11px] uppercase tracking-[0.18em] text-charcoal-soft hover:text-charcoal no-underline"
          aria-label="View all replies"
        >
          View all →
        </Link>
      </div>

      {loading && <RepliesSnippetSkeleton />}

      {!loading && error && (
        <Card variant="paper" className="p-6">
          <p className="text-sm text-rust" role="alert">
            {error}
          </p>
        </Card>
      )}

      {!loading && !error && replies.length === 0 && (
        <EmptyCard
          heading={<>No replies yet.</>}
          description="Inbound replies are tone-classified the moment they arrive and surface here."
        />
      )}

      {!loading && !error && replies.length > 0 && (
        <div className="border-[1.5px] border-charcoal rounded-card overflow-hidden">
          <ul className="list-none m-0 p-0">
            {replies.map((reply) => (
              <ReplyRow key={reply.id} reply={reply} />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

export function Dashboard() {
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  const [, setChatContext] = useChatContext();
  const { founder, concierge } = useAuth();
  // Founders with chatFirstUiMode = true get the new chat-first canvas:
  // hero voice card + existing dashboard sections in the main column +
  // pinned cards on the right. Founders in comfort mode get the
  // original layout untouched.
  const useChatFirstLayout = founder?.chatFirstUiMode === true;
  // Concierge state for the active project drives the banner. We look
  // up by projectId (the chat-first dashboard always has one — the
  // founder is dropped here from the project picker).
  const conciergeForProject = projectId
    ? (concierge.find((c) => c.projectId === projectId) ?? null)
    : null;

  // Per-section state — three independent fetches. We deliberately do NOT
  // bundle them under a single loading/error so that one failure does not
  // hide the other sections. Each section renders its own skeleton + error.
  const [usage, setUsage] = useState<MonthlyUsage | null>(null);
  const [usageLoading, setUsageLoading] = useState(true);
  const [usageError, setUsageError] = useState<string | null>(null);

  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [draftsLoading, setDraftsLoading] = useState(true);
  const [draftsError, setDraftsError] = useState<string | null>(null);

  const [replies, setReplies] = useState<Reply[]>([]);
  const [repliesLoading, setRepliesLoading] = useState(true);
  const [repliesError, setRepliesError] = useState<string | null>(null);

  useEffect(() => {
    // Reuse the existing "queue" chat context — the dashboard is conceptually
    // the queue + more, and there isn't a dedicated `dashboard` kind in the
    // ChatPageContext union yet. Adding a new kind is a follow-up.
    setChatContext({ kind: 'queue' });
    return () => setChatContext({ kind: 'none' });
  }, [setChatContext]);

  useEffect(() => {
    if (!projectId) {
      const msg = 'No active project selected. Go to Projects and select one.';
      setUsageError(msg);
      setDraftsError(msg);
      setRepliesError(msg);
      setUsageLoading(false);
      setDraftsLoading(false);
      setRepliesLoading(false);
      return;
    }

    // Three independent fetches — explicit per-promise catches so a single
    // failure does not blow up the other sections. Compare with analytics.tsx
    // which uses Promise.all + a single error string; here we want partial
    // success rendering.
    void getMonthlyUsage(projectId)
      .then((data) => {
        setUsage(data);
        setUsageError(null);
      })
      .catch((err: unknown) => {
        setUsageError(err instanceof Error ? err.message : 'Failed to load metrics');
      })
      .finally(() => {
        setUsageLoading(false);
      });

    void listDrafts(projectId, { status: 'pending', limit: DRAFTS_SNIPPET_LIMIT })
      .then((result) => {
        setDrafts(result.data);
        setDraftsError(null);
      })
      .catch((err: unknown) => {
        setDraftsError(err instanceof Error ? err.message : 'Failed to load drafts');
      })
      .finally(() => {
        setDraftsLoading(false);
      });

    void listReplies(projectId, { limit: REPLIES_SNIPPET_LIMIT })
      .then((result) => {
        setReplies(result.data);
        setRepliesError(null);
      })
      .catch((err: unknown) => {
        setRepliesError(err instanceof Error ? err.message : 'Failed to load replies');
      })
      .finally(() => {
        setRepliesLoading(false);
      });
  }, [projectId]);

  function handleDraftUpdate(updated: Draft) {
    setDrafts((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
  }

  if (useChatFirstLayout) {
    return (
      <div className="py-6 px-4 md:py-10 md:px-8 lg:px-10 flex flex-col lg:flex-row gap-6 lg:gap-8">
        <div className="flex-1 min-w-0 space-y-6 md:space-y-8">
          {projectId && (
            <ConciergeBanner projectId={projectId} conciergeState={conciergeForProject} />
          )}
          <HeroVoiceCard projectId={projectId ?? undefined} />
          <InlineChatCallout />
          <MetricStrip loading={usageLoading} error={usageError} usage={usage} />
          <DraftsSnippet
            loading={draftsLoading}
            error={draftsError}
            drafts={drafts}
            onUpdate={handleDraftUpdate}
          />
          <RepliesSnippet loading={repliesLoading} error={repliesError} replies={replies} />
          {projectId && <InsightsSection projectId={projectId} />}
        </div>
        {projectId && <PinnedCardsColumn projectId={projectId} />}
      </div>
    );
  }

  return (
    <div className="py-6 px-4 md:py-12 md:px-8 lg:px-12 space-y-8 md:space-y-10">
      <SectionHead
        eyebrow="Dashboard"
        heading={
          <>
            Your <em>workspace</em>
          </>
        }
        sub="One page, every signal. Drafts, replies, and headline numbers without the tab-hop."
      />

      <MetricStrip loading={usageLoading} error={usageError} usage={usage} />

      {/* Mobile-only chart shortcut — collapses what would be inline charts
          on a richer dashboard to a single "View detailed analytics" link
          per M2 §5.2. Hidden at md+ where the strip + snippets already fit. */}
      <AnalyticsShortcut />

      <DraftsSnippet
        loading={draftsLoading}
        error={draftsError}
        drafts={drafts}
        onUpdate={handleDraftUpdate}
      />

      <RepliesSnippet loading={repliesLoading} error={repliesError} replies={replies} />

      {projectId && <InsightsSection projectId={projectId} />}
    </div>
  );
}
