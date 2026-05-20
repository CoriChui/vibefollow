/**
 * PinnedCardsColumn — the right-side ~280px column on the chat-first
 * dashboard. Three persistent at-a-glance cards so the founder doesn't
 * have to ask the chat for every count.
 *
 * Default slots:
 *   1. Pending drafts count   — link to /projects/queue?status=pending
 *   2. Last 3 replies         — link to /projects/replies
 *   3. Today's auto-sends      — link to /projects/queue?status=auto_sent
 *
 * Hidden below the 1024px viewport (chat owns the screen on tablets).
 * Each card is independently loaded so a failure in one slot doesn't
 * blank the column.
 */

import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { DateTime } from 'luxon';
import { listDrafts } from '@/lib/drafts-client';
import { listReplies, type Reply } from '@/lib/replies-client';
import { Card } from '@/components/ui/card';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Skeleton } from '@/components/ui/skeleton';

interface Props {
  projectId: string;
}

interface SlotState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
}

function emptyState<T>(): SlotState<T> {
  return { data: null, loading: true, error: null };
}

export function PinnedCardsColumn({ projectId }: Props) {
  const [pending, setPending] = useState<SlotState<number>>(emptyState());
  const [replies, setReplies] = useState<SlotState<Reply[]>>(emptyState());
  const [autoSent, setAutoSent] = useState<SlotState<number>>(emptyState());

  useEffect(() => {
    let cancelled = false;
    listDrafts(projectId, { status: 'pending', limit: 1 })
      .then((res) => {
        if (cancelled) return;
        setPending({ data: res.meta.pagination.total, loading: false, error: null });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setPending({
          data: null,
          loading: false,
          error: err instanceof Error ? err.message : 'Failed to load',
        });
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;
    listReplies(projectId, { limit: 3 })
      .then((res) => {
        if (cancelled) return;
        setReplies({ data: res.data, loading: false, error: null });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setReplies({
          data: null,
          loading: false,
          error: err instanceof Error ? err.message : 'Failed to load',
        });
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;
    // Today's auto-sends: a today-only date filter would require a server
    // change; for the pinned glance we use the total auto_sent count and
    // label it "Recent auto-sends" so the copy is honest.
    listDrafts(projectId, { status: 'auto_sent', limit: 1 })
      .then((res) => {
        if (cancelled) return;
        setAutoSent({ data: res.meta.pagination.total, loading: false, error: null });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setAutoSent({
          data: null,
          loading: false,
          error: err instanceof Error ? err.message : 'Failed to load',
        });
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  return (
    <aside aria-label="Pinned cards" className="hidden lg:flex flex-col gap-4 w-[280px] flex-none">
      {/* Pending drafts */}
      <PinnedCard
        title="Pending drafts"
        href="/projects/queue?status=pending"
        loading={pending.loading}
        error={pending.error}
      >
        <span className="font-serif font-black text-[42px] leading-none text-charcoal">
          {pending.data ?? 0}
        </span>
        <span className="block mt-2 text-[12px] text-charcoal-soft">awaiting approval</span>
      </PinnedCard>

      {/* Last 3 replies */}
      <PinnedCard
        title="Last replies"
        href="/projects/replies"
        loading={replies.loading}
        error={replies.error}
      >
        {replies.data && replies.data.length > 0 ? (
          <ul className="space-y-2" aria-label="Recent replies">
            {replies.data.slice(0, 3).map((reply) => (
              <li key={reply.id} className="flex items-start gap-2">
                <ToneBadge tone={reply.tone} />
                <div className="min-w-0 flex-1">
                  <div className="text-[12px] font-medium text-charcoal truncate">
                    {reply.fromEmail}
                  </div>
                  <div className="text-[11px] text-charcoal-soft">
                    {DateTime.fromISO(reply.receivedAt).toRelative() ?? '—'}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[12px] text-charcoal-soft italic">No replies yet.</p>
        )}
      </PinnedCard>

      {/* Recent auto-sends */}
      <PinnedCard
        title="Recent auto-sends"
        href="/projects/queue?status=auto_sent"
        loading={autoSent.loading}
        error={autoSent.error}
      >
        <span className="font-serif font-black text-[42px] leading-none text-charcoal">
          {autoSent.data ?? 0}
        </span>
        <span className="block mt-2 text-[12px] text-charcoal-soft">delivered without review</span>
      </PinnedCard>
    </aside>
  );
}

interface PinnedCardProps {
  title: string;
  href: string;
  loading: boolean;
  error: string | null;
  children: React.ReactNode;
}

function PinnedCard({ title, href, loading, error, children }: PinnedCardProps) {
  return (
    <Card variant="paper" className="p-4 md:p-5">
      <header className="flex items-center justify-between mb-3">
        <Eyebrow tone="teal" prefix="none">
          {title}
        </Eyebrow>
        <Link
          to={href}
          className="text-[10px] font-mono uppercase tracking-[0.18em] text-charcoal-soft hover:text-charcoal transition-colors no-underline"
        >
          Open →
        </Link>
      </header>
      {loading ? (
        <Skeleton className="h-12 w-3/4" />
      ) : error ? (
        <p className="text-[12px] text-rust" role="alert">
          {error}
        </p>
      ) : (
        children
      )}
    </Card>
  );
}

function ToneBadge({ tone }: { tone: Reply['tone'] }) {
  const cfg =
    tone === 'positive'
      ? { label: '+', cls: 'bg-teal/15 text-teal-deep' }
      : tone === 'negative'
        ? { label: '−', cls: 'bg-rust/15 text-rust' }
        : { label: '·', cls: 'bg-line text-charcoal-soft' };
  return (
    <span
      className={`flex-none w-5 h-5 rounded-full grid place-items-center text-[11px] font-mono font-bold ${cfg.cls}`}
      aria-label={tone ?? 'neutral'}
    >
      {cfg.label}
    </span>
  );
}
