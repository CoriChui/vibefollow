/**
 * ActivityFeed — chronological "what the AI did today" stream.
 *
 * Replaces the three separate sections (Pending drafts / Recent
 * replies / What the AI flagged) on the dashboard with one
 * chronological narrative column. Each item is a single moment in the
 * AI's day — a draft generated, a reply tone-classified, an insight
 * surfaced — and links out to the relevant detail page.
 *
 * The feed is composed client-side from data the dashboard already
 * fetches (drafts, replies, insights). No new endpoint. As more event
 * types ship (auto_sent, reply_actioned, audience_grew, etc.) extend
 * the union and the mapper at the bottom of this file.
 */

import { useState } from 'react';
import { Link } from 'react-router';
import { DateTime } from 'luxon';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import type { Draft } from '@/lib/drafts-client';
import type { Reply } from '@/lib/replies-client';
import type { Insight } from '@/lib/insights-client';

/**
 * Collapse threshold (founder UX 2026-05-25): only the first
 * COLLAPSED_LIMIT items render by default; the rest sit behind a
 * "Show more" affordance. Picked to fit roughly one viewport's worth
 * of feed rows below the hero section on a typical laptop without
 * extra scroll.
 */
const COLLAPSED_LIMIT = 10;

interface Props {
  drafts: Draft[];
  replies: Reply[];
  insights: Insight[];
  loading: boolean;
}

type FeedItemKind = 'draft' | 'reply' | 'insight';

interface FeedItem {
  id: string;
  kind: FeedItemKind;
  occurredAt: string;
  title: string;
  detail?: string;
  href?: string;
  badge?: { label: string; tone: 'rust' | 'teal' | 'mustard' | 'neutral' };
}

function draftToFeed(d: Draft): FeedItem {
  const statusBadge =
    d.status === 'pending'
      ? { label: 'Pending', tone: 'rust' as const }
      : d.status === 'auto_sent'
        ? { label: 'Auto-sent', tone: 'teal' as const }
        : d.status === 'approved'
          ? { label: 'Approved', tone: 'teal' as const }
          : d.status === 'skipped'
            ? { label: 'Skipped', tone: 'neutral' as const }
            : { label: d.status, tone: 'neutral' as const };
  return {
    id: `draft-${d.id}`,
    kind: 'draft',
    occurredAt: d.sentAt ?? d.createdAt,
    title: d.subject || 'AI drafted an email',
    detail:
      d.status === 'pending' && d.deadlineAt
        ? `Auto-sends ${DateTime.fromISO(d.deadlineAt).toRelative() ?? 'soon'}.`
        : (d.reasoning ?? undefined),
    href: '/projects/queue?status=pending',
    badge: statusBadge,
  };
}

function replyToFeed(r: Reply): FeedItem {
  const tone =
    r.tone === 'positive'
      ? { label: 'Positive', tone: 'teal' as const }
      : r.tone === 'negative'
        ? { label: 'Negative', tone: 'rust' as const }
        : { label: 'Neutral', tone: 'neutral' as const };
  return {
    id: `reply-${r.id}`,
    kind: 'reply',
    occurredAt: r.receivedAt,
    title: `Reply from ${r.fromEmail}`,
    detail: r.subject || undefined,
    href: `/projects/replies/${r.id}`,
    badge: tone,
  };
}

function insightToFeed(i: Insight): FeedItem {
  return {
    id: `insight-${i.id}`,
    kind: 'insight',
    occurredAt: i.generatedAt,
    title: i.title,
    detail: i.body,
    href: i.action?.kind === 'route' ? i.action.route : undefined,
    badge: {
      label: i.severity === 'urgent' ? 'Flag' : i.severity === 'observation' ? 'AI' : 'Note',
      tone: i.severity === 'urgent' ? 'rust' : i.severity === 'observation' ? 'teal' : 'mustard',
    },
  };
}

function buildFeed(props: Pick<Props, 'drafts' | 'replies' | 'insights'>): FeedItem[] {
  const items: FeedItem[] = [
    ...props.drafts.map(draftToFeed),
    ...props.replies.map(replyToFeed),
    ...props.insights.map(insightToFeed),
  ];
  items.sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime());
  return items.slice(0, 20);
}

const TONE_CLASS: Record<NonNullable<FeedItem['badge']>['tone'], string> = {
  rust: 'bg-rust/15 text-rust border-rust/30',
  teal: 'bg-teal/15 text-teal-deep border-teal/30',
  mustard: 'bg-mustard/15 text-mustard border-mustard/30',
  neutral: 'bg-line text-charcoal-soft border-line',
};

const KIND_RAIL: Record<FeedItemKind, string> = {
  draft: 'border-l-rust',
  reply: 'border-l-teal-deep',
  insight: 'border-l-mustard',
};

export function ActivityFeed({ drafts, replies, insights, loading }: Props) {
  const items = buildFeed({ drafts, replies, insights });
  const [expanded, setExpanded] = useState(false);
  const overflowCount = Math.max(0, items.length - COLLAPSED_LIMIT);
  const visibleItems = expanded ? items : items.slice(0, COLLAPSED_LIMIT);

  return (
    <section className="space-y-4" aria-label="Activity feed">
      <div className="flex items-end justify-between gap-4">
        <div>
          <Eyebrow tone="rust" prefix="rule" className="mb-2">
            Activity
          </Eyebrow>
          <h3 className="font-serif font-bold text-[28px] leading-none tracking-[-0.02em]">
            What the AI is doing
          </h3>
        </div>
      </div>

      {loading && (
        <div className="space-y-2" aria-busy="true">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-[64px] w-full rounded-card" />
          ))}
        </div>
      )}

      {!loading && items.length === 0 && (
        <Card variant="paper" className="p-8 text-center">
          <p className="font-serif italic text-charcoal text-[18px]">“Nothing has happened yet.”</p>
          <p className="mt-2 text-[13px] text-charcoal-soft leading-relaxed max-w-[460px] mx-auto">
            Drafts, replies, and flags will arrive here in real time as the AI watches your
            pipeline. Send your first event, or voice your first campaign above to start the stream.
          </p>
        </Card>
      )}

      {!loading && items.length > 0 && (
        <>
          <ul className="space-y-2" data-testid="activity-feed-list">
            {visibleItems.map((item) => (
              <li key={item.id}>
                <FeedRow item={item} />
              </li>
            ))}
          </ul>
          {overflowCount > 0 && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                aria-expanded={expanded}
                data-testid="activity-feed-toggle"
                className="font-mono text-[11px] uppercase tracking-[0.18em] text-charcoal-soft hover:text-charcoal transition-colors"
              >
                {expanded ? 'Show less' : `Show ${overflowCount} more`} →
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function FeedRow({ item }: { item: FeedItem }) {
  // Concise relative time (e.g. "2 minutes ago" → "2m ago") so the
  // right-anchored column stays narrow and the feed reads at-a-glance.
  const when = formatRelative(item.occurredAt);
  const inner = (
    <div
      className={`flex items-center gap-4 px-4 py-3 rounded-card border-[1.5px] border-line border-l-[3px] ${KIND_RAIL[item.kind]} bg-paper hover:bg-cream-warm/50 transition-colors`}
    >
      <div className="flex-1 min-w-0">
        {item.badge && (
          <span
            className={`inline-flex items-center px-1.5 py-[1px] rounded-pill border-[1px] font-mono text-[9px] uppercase tracking-[0.14em] mb-1 ${TONE_CLASS[item.badge.tone]}`}
          >
            {item.badge.label}
          </span>
        )}
        <p className="text-[14px] font-medium text-charcoal truncate">{item.title}</p>
        {item.detail && (
          <p className="text-[12px] text-charcoal-soft mt-0.5 line-clamp-2">{item.detail}</p>
        )}
      </div>
      {/* Time column — right-anchored monospace. Width is fixed at
          80px so the chronological spine on the right edge of every
          row aligns down the page; the founder scans it like a
          changelog. */}
      <span className="flex-none w-[80px] text-right font-mono text-[11px] uppercase tracking-[0.14em] text-charcoal-soft">
        {when}
      </span>
    </div>
  );
  if (item.href) {
    return (
      <Link to={item.href} aria-label={item.title} className="block no-underline">
        {inner}
      </Link>
    );
  }
  return inner;
}

/**
 * Compact "X ago" formatter for the right-aligned time column. Luxon
 * is happy producing "2 minutes ago", but at the strip's narrow
 * width we want "2m", "5h", "3d". Anything older than 7d shows a
 * date so the spine remains scannable.
 */
function formatRelative(iso: string): string {
  const d = DateTime.fromISO(iso);
  if (!d.isValid) return '—';
  const now = DateTime.local();
  const diff = now.diff(d);
  const seconds = Math.floor(diff.as('seconds'));
  if (seconds < 60) return 'now';
  const minutes = Math.floor(diff.as('minutes'));
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(diff.as('hours'));
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(diff.as('days'));
  if (days < 7) return `${days}d ago`;
  return d.toFormat('LLL d');
}
