/**
 * SparklineStrip — slim 7-day rolling activity row at the bottom of
 * the hero card. Three cells (drafts, sends, replies), each with a
 * label, 7-day total, sparkline, and weekday tick row. Vertical
 * hairlines separate the cells so the strip reads as one piece, not
 * three loose tiles.
 *
 * Series are computed in the parent (Dashboard) from already-fetched
 * drafts + replies arrays — no new endpoint. The fetch limits cap
 * the lookback at ~60 records each, sufficient for the dashboard's
 * intended scale.
 */

import { DateTime } from 'luxon';
import { ChevronsUpDown } from 'lucide-react';
import { cn } from '@/lib/utils';

interface Props {
  drafts: { createdAt: string }[];
  sends: { sentAt: string | null }[];
  replies: { receivedAt: string }[];
  /** When true, drops the outer card chrome so the strip can sit
   *  inside another container — e.g. the hero's bottom ribbon. */
  bare?: boolean;
  /** When provided, the entire strip becomes a button that opens the
   *  detailed analytics overlay. An expand glyph appears at the right
   *  edge as the affordance hint. */
  onOpen?: () => void;
}

const DAYS_IN_WINDOW = 7;
// Mon..Sun two-letter ticks, indexed by Luxon weekday (1=Mon..7=Sun).
const WEEKDAY_LABELS: Record<number, string> = {
  1: 'M',
  2: 'T',
  3: 'W',
  4: 'T',
  5: 'F',
  6: 'S',
  7: 'S',
};

function bucketByDay(timestamps: (string | null | undefined)[]): number[] {
  const buckets = Array<number>(DAYS_IN_WINDOW).fill(0);
  const today = DateTime.local().startOf('day');
  for (const raw of timestamps) {
    if (!raw) continue;
    const d = DateTime.fromISO(raw).startOf('day');
    const diff = Math.floor(today.diff(d, 'days').days);
    if (diff < 0 || diff >= DAYS_IN_WINDOW) continue;
    buckets[DAYS_IN_WINDOW - 1 - diff] += 1;
  }
  return buckets;
}

function weekdayTicks(): string[] {
  const today = DateTime.local().startOf('day');
  const out: string[] = [];
  for (let i = DAYS_IN_WINDOW - 1; i >= 0; i--) {
    const d = today.minus({ days: i });
    out.push(WEEKDAY_LABELS[d.weekday] ?? '·');
  }
  return out;
}

interface CellProps {
  label: string;
  series: number[];
  ticks: string[];
  color: 'rust' | 'teal' | 'mustard';
}

function Cell({ label, series, ticks, color }: CellProps) {
  const total = series.reduce((a, b) => a + b, 0);
  const max = Math.max(1, ...series);
  const w = 96;
  const h = 26;
  const stepX = series.length > 1 ? w / (series.length - 1) : w;
  const pad = 3;
  const usableH = h - pad * 2;
  const points = series
    .map((v, i) => {
      const x = i * stepX;
      const y = pad + (1 - v / max) * usableH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const stroke = color === 'rust' ? '#c8694c' : color === 'teal' ? '#436f6b' : '#c19a4b';
  const labelColorClass =
    color === 'rust' ? 'text-rust' : color === 'teal' ? 'text-teal-deep' : 'text-mustard';
  // Build a stepped area-fill polygon under the line so the chart has
  // a touch of body — purely visual; the value the eye reads is still
  // the line + today-dot.
  const areaPoints = `0,${h - pad} ` + points + ` ${(series.length - 1) * stepX},${h - pad}`;
  return (
    <div className="flex items-center gap-3 min-w-0 px-2">
      <div className="min-w-0">
        <div
          className={cn('font-mono text-[10px] uppercase tracking-[0.22em] mb-1', labelColorClass)}
        >
          {label}
        </div>
        <div className="font-serif font-black text-[26px] leading-none tracking-[-0.02em] text-charcoal">
          {total}
        </div>
      </div>
      <div className="flex-1 min-w-0 flex flex-col items-stretch gap-1">
        <svg
          viewBox={`0 0 ${w} ${h}`}
          width="100%"
          height={h}
          preserveAspectRatio="none"
          aria-hidden="true"
          className="flex-none"
        >
          {/* Baseline */}
          <line
            x1="0"
            y1={h - pad}
            x2={w}
            y2={h - pad}
            stroke="currentColor"
            strokeOpacity="0.18"
            strokeWidth="1"
          />
          {/* Area fill under the line — adds quiet body to the chart. */}
          <polygon points={areaPoints} fill={stroke} fillOpacity="0.08" />
          {/* Sparkline path */}
          <polyline
            points={points}
            fill="none"
            stroke={stroke}
            strokeWidth="1.5"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          {/* Today dot */}
          <circle
            cx={(series.length - 1) * stepX}
            cy={pad + (1 - series[series.length - 1] / max) * usableH}
            r="2.5"
            fill={stroke}
          />
        </svg>
        {/* Weekday ticks — equal-width spans so the column underneath
            each sparkline x-position carries its weekday label. */}
        <div
          className="grid font-mono text-[9px] uppercase tracking-[0.18em] text-charcoal-soft/70"
          style={{ gridTemplateColumns: `repeat(${ticks.length}, minmax(0, 1fr))` }}
          aria-hidden="true"
        >
          {ticks.map((t, i) => (
            <span key={i} className="text-center">
              {t}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

export function SparklineStrip({ drafts, sends, replies, bare = false, onOpen }: Props) {
  const draftSeries = bucketByDay(drafts.map((d) => d.createdAt));
  const sendSeries = bucketByDay(sends.map((s) => s.sentAt));
  const replySeries = bucketByDay(replies.map((r) => r.receivedAt));
  const ticks = weekdayTicks();

  const cells = (
    <div
      className={cn(
        'flex-1 grid grid-cols-1 sm:grid-cols-3 gap-y-4',
        // Vertical hairline dividers between cells at sm+. divide-x
        // adds a left border to every child except the first — the
        // dividing line reads as a single strip rather than three
        // loose tiles. divide-line picks the muted brand colour.
        'sm:divide-x sm:divide-line',
      )}
    >
      <Cell label="Drafts · 7d" series={draftSeries} ticks={ticks} color="mustard" />
      <Cell label="Sends · 7d" series={sendSeries} ticks={ticks} color="teal" />
      <Cell label="Replies · 7d" series={replySeries} ticks={ticks} color="rust" />
    </div>
  );

  // When `onOpen` is provided the ribbon doubles as a button — clicking
  // anywhere on it opens the detailed analytics overlay. We render the
  // cells inside a <button> with an expand glyph at the right edge as
  // the affordance hint.
  if (onOpen) {
    return (
      <button
        type="button"
        data-testid="sparkline-strip"
        onClick={onOpen}
        aria-label="Open detailed analytics"
        className={cn(
          'group w-full flex items-center gap-4 text-left',
          'hover:bg-cream-warm/30 transition-colors',
          bare ? '' : 'px-5 py-4 border-[1.5px] border-charcoal rounded-card bg-paper',
        )}
      >
        {cells}
        <span
          aria-hidden="true"
          className="flex-none flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft group-hover:text-charcoal transition-colors"
        >
          <span className="hidden md:inline">Open reports</span>
          <ChevronsUpDown
            className="w-[14px] h-[14px] rotate-45 group-hover:rotate-90 transition-transform"
            strokeWidth={1.75}
          />
        </span>
      </button>
    );
  }

  return (
    <div
      data-testid="sparkline-strip"
      className={cn(bare ? '' : 'px-5 py-4 border-[1.5px] border-charcoal rounded-card bg-paper')}
      aria-label="Last 7 days at a glance"
    >
      {cells}
    </div>
  );
}
