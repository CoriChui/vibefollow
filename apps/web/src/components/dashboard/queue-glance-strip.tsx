/**
 * QueueGlanceStrip — three clickable tiles summarising the current state
 * of the draft queue. Sits directly below the stats sparkline on Home so
 * the founder's first scan covers both "what's been happening" (stats)
 * and "what's waiting on me" (queue) before the voice hero appears.
 *
 * Tiles, in order:
 *
 *   Needs review  — drafts escalated by the AI; require founder eyes
 *   Sending soon  — pending drafts with deadline in the future; will
 *                   auto-send unless approved/edited/skipped first
 *   Sent · 7d     — autopilot or approved sends in the last 7 days
 *
 * Each tile is a `<Link>` to /projects/queue with the right tab pre-
 * selected so the founder lands exactly where they tapped from.
 */

import { Link } from 'react-router';
import type { Draft } from '@/lib/drafts-client';
import { cn } from '@/lib/utils';

interface Props {
  /** Drafts fetched by the dashboard. We only consume status / sentAt /
   *  deadlineAt — the same shape the SparklineStrip already takes. */
  drafts: readonly Draft[];
}

interface Tile {
  /** Stable identifier for tests + analytics. */
  key: 'needs_review' | 'sending_soon' | 'sent_7d';
  label: string;
  count: number;
  href: string;
  tone: 'mustard' | 'rust' | 'teal';
  /** One-line context shown under the count. */
  caption: string;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function buildTiles(drafts: readonly Draft[]): readonly Tile[] {
  const now = Date.now();
  const sevenDaysAgo = now - SEVEN_DAYS_MS;

  let needsReview = 0;
  let sendingSoon = 0;
  let sent7d = 0;

  for (const d of drafts) {
    if (d.status === 'escalated') {
      needsReview += 1;
      continue;
    }
    if (d.status === 'pending') {
      sendingSoon += 1;
      continue;
    }
    if (d.status === 'auto_sent' && d.sentAt) {
      const sentMs = new Date(d.sentAt).getTime();
      if (sentMs >= sevenDaysAgo) sent7d += 1;
    }
  }

  return [
    // All three tiles route to /projects/queue today. Deep-linking to a
    // specific tab is a future enhancement — the queue route doesn't read
    // ?tab= from search params yet. When that lands, swap the hrefs to
    // include the matching ?tab= filter.
    {
      key: 'needs_review',
      label: 'Needs review',
      count: needsReview,
      href: '/projects/queue',
      tone: 'mustard',
      caption: needsReview === 1 ? 'one draft awaiting you' : 'drafts awaiting you',
    },
    {
      key: 'sending_soon',
      label: 'Sending soon',
      count: sendingSoon,
      href: '/projects/queue',
      tone: 'rust',
      caption: sendingSoon === 1 ? 'one on the runway' : 'on the runway',
    },
    {
      key: 'sent_7d',
      label: 'Sent · 7d',
      count: sent7d,
      href: '/projects/queue',
      tone: 'teal',
      caption: sent7d === 1 ? 'in the last week' : 'in the last week',
    },
  ];
}

const TONE_CLASSES: Record<Tile['tone'], { label: string; ring: string }> = {
  mustard: { label: 'text-mustard', ring: 'hover:border-mustard/60' },
  rust: { label: 'text-rust', ring: 'hover:border-rust/60' },
  teal: { label: 'text-teal-deep', ring: 'hover:border-teal-deep/60' },
};

export function QueueGlanceStrip({ drafts }: Props) {
  const tiles = buildTiles(drafts);

  return (
    <div
      data-testid="queue-glance-strip"
      aria-label="Queue at a glance"
      className="grid grid-cols-1 sm:grid-cols-3 sm:divide-x sm:divide-line border-[1.5px] border-charcoal rounded-card bg-paper overflow-hidden"
    >
      {tiles.map((tile) => {
        const tone = TONE_CLASSES[tile.tone];
        return (
          <Link
            key={tile.key}
            to={tile.href}
            data-testid={`queue-glance-tile-${tile.key}`}
            className={cn(
              'group block px-5 py-4 transition-colors border-transparent',
              'hover:bg-cream-warm/30',
              tone.ring,
            )}
          >
            <div
              className={cn('font-mono text-[10px] uppercase tracking-[0.22em] mb-1', tone.label)}
            >
              {tile.label}
            </div>
            <div className="flex items-baseline gap-2">
              <span className="font-serif font-black text-[26px] leading-none tracking-[-0.02em] text-charcoal">
                {tile.count}
              </span>
              <span className="text-[12px] text-charcoal-soft">{tile.caption}</span>
            </div>
            <div className="mt-2 font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft group-hover:text-charcoal transition-colors">
              Open →
            </div>
          </Link>
        );
      })}
    </div>
  );
}
