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
            § 01 — Draft queue
          </Eyebrow>
          <h3 className="font-serif font-bold text-[28px] leading-none tracking-[-0.02em] [&_em]:italic [&_em]:text-orange">
            Pending <em>drafts.</em>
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
  return (
    <div
      className="border-[1.5px] border-charcoal rounded-card overflow-hidden"
      aria-busy="true"
      aria-label="Loading replies"
    >
      {Array.from({ length: 4 }).map((_, i) => (
        <div
          key={i}
          className="grid gap-4 px-5 py-4 items-center border-b-[1.5px] border-line last:border-b-0 bg-paper"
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
    </div>
  );
}

function RepliesSnippet({ loading, error, replies }: RepliesSnippetProps) {
  return (
    <section className="space-y-4">
      <div className="flex items-end justify-between gap-4">
        <div>
          <Eyebrow tone="teal" prefix="none" className="mb-2">
            § 02 — Inbox
          </Eyebrow>
          <h3 className="font-serif font-bold text-[28px] leading-none tracking-[-0.02em] [&_em]:italic [&_em]:text-orange">
            Recent <em>replies.</em>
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

// ─── Section: Insights placeholder ────────────────────────────────────────────
// Reserved for R19 (hot-case banner). Today this renders static placeholder
// copy with a mustard-accent eyebrow so the layout is stable but no fake
// recommendations are surfaced.

function InsightsPlaceholder() {
  return (
    <section className="space-y-4" aria-label="Insights">
      <div>
        <div
          className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.22em] text-mustard mb-2"
          data-testid="insights-eyebrow"
        >
          <span className="flex-none w-7 h-[1.5px] bg-mustard" aria-hidden="true" />§ 03 — Insights
        </div>
        <h3 className="font-serif font-bold text-[28px] leading-none tracking-[-0.02em] [&_em]:italic [&_em]:text-orange">
          What the AI <em>flagged.</em>
        </h3>
      </div>
      <Card variant="paper" className="p-6">
        <p className="text-[14px] text-charcoal-soft leading-relaxed">
          No outstanding items the AI flagged today.
        </p>
      </Card>
    </section>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

export function Dashboard() {
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  const [, setChatContext] = useChatContext();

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

  return (
    <div className="py-12 px-8 lg:px-12 space-y-10">
      <SectionHead
        eyebrow="§ 00 — Dashboard"
        heading={
          <>
            Your <em>workspace.</em>
          </>
        }
        sub="One page, every signal. Drafts, replies, and headline numbers without the tab-hop."
      />

      <MetricStrip loading={usageLoading} error={usageError} usage={usage} />

      <DraftsSnippet
        loading={draftsLoading}
        error={draftsError}
        drafts={drafts}
        onUpdate={handleDraftUpdate}
      />

      <RepliesSnippet loading={repliesLoading} error={repliesError} replies={replies} />

      <InsightsPlaceholder />
    </div>
  );
}
