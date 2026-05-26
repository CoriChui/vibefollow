// Replies route — mid-century redesign. Polling and data hooks unchanged.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { DateTime } from 'luxon';
import { listReplies, type Reply, type ReplyIntent } from '@/lib/replies-client';
import { readCache, writeCache } from '@/lib/route-cache';
import { SectionHead } from '@/components/ui/section-head';
import { EmptyCard } from '@/components/ui/empty-card';
import { IntentChip, INTENT_LABELS } from '@/components/intent-chip';
import { Pill } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { useIsBelow } from '@/lib/viewport';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';
const POLL_INTERVAL_MS = 10_000;
/** Debounce window for the free-text search before firing the API call. */
const SEARCH_DEBOUNCE_MS = 300;

const INTENT_OPTIONS: Array<{ value: ReplyIntent | 'all'; label: string }> = [
  { value: 'all', label: 'All intents' },
  { value: 'interested', label: INTENT_LABELS.interested },
  { value: 'objection', label: INTENT_LABELS.objection },
  { value: 'question', label: INTENT_LABELS.question },
  { value: 'meeting_request', label: INTENT_LABELS.meeting_request },
  { value: 'unsubscribe_intent', label: INTENT_LABELS.unsubscribe_intent },
  { value: 'support_issue', label: INTENT_LABELS.support_issue },
  { value: 'out_of_office', label: INTENT_LABELS.out_of_office },
  { value: 'other', label: INTENT_LABELS.other },
];

const TONE_OPTIONS: Array<{ value: 'all' | 'positive' | 'neutral' | 'negative'; label: string }> = [
  { value: 'all', label: 'All tones' },
  { value: 'positive', label: 'Positive' },
  { value: 'neutral', label: 'Neutral' },
  { value: 'negative', label: 'Negative' },
];

type ReplyTone = NonNullable<Reply['tone']>;

/** Map API tone → Pill variant */
export function toneVariant(tone: ReplyTone | null): 'approved' | 'pending' | 'skipped' {
  if (tone === 'positive') return 'approved';
  if (tone === 'negative') return 'pending';
  return 'skipped';
}

/** Preserve original toneBadgeClass export for reply-detail import */
export function toneBadgeClass(tone: ReplyTone | null): string {
  if (tone === 'positive') return 'bg-green-100 text-green-800 border-green-200';
  if (tone === 'negative') return 'bg-red-100 text-red-800 border-red-200';
  return 'bg-gray-100 text-gray-600 border-gray-200';
}

/** Inline pill that matches IntentChip's visual weight — used in the list row. */
function TonePill({ tone }: { tone: ReplyTone }) {
  return <Pill variant={toneVariant(tone)}>{tone}</Pill>;
}

function formatReceivedAt(receivedAt: string): string {
  return DateTime.fromISO(receivedAt, { zone: 'UTC' }).toFormat('d MMM · HH:mm');
}

/** Derive initials from email */
function emailInitials(email: string): string {
  const local = email.split('@')[0] ?? '';
  const parts = local.split(/[._-]/);
  if (parts.length >= 2) {
    return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase();
  }
  return local.slice(0, 2).toUpperCase();
}

const AVATAR_COLORS = ['#E8743C', '#4A7C7E', '#D4A53A', '#B14F2B', '#355E60', '#1F1A14'];
function avatarColor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

// Exported for reuse by /projects/dashboard (R16) so the inbox snippet on the
// dashboard renders rows that are byte-for-byte identical to the full inbox.
//
// Responsive layout via `useIsBelow('md')`:
//   md+   : 5-column grid (avatar | from+subject | tone | intent | time) —
//           the production layout, byte-identical to pre-M2.
//   <md   : single-row stacked card — avatar at left, from/subject column
//           takes remaining width, and tone+intent pills + time live on a
//           second line under the subject.
//
// Render branches (not CSS-hidden duplicates) because both shells in the
// DOM at once would create duplicate text nodes that getByText() in tests
// can't disambiguate. JSDOM defaults matchMedia to `false`, so the mobile
// branch renders by default in tests — column-header coverage and other
// assertions are adjusted accordingly in `replies.test.tsx`.
//
// Tapping the whole `<Link>` navigates to the reply detail at every
// viewport, so list-only behaviour at <md is achieved by simply not
// rendering an inline preview pane (replies.tsx never had one — the
// preview lives on the reply-detail route).
export function ReplyRow({ reply }: { reply: Reply }) {
  const color = avatarColor(reply.id);
  const initials = emailInitials(reply.fromEmail);
  const isMobile = useIsBelow('md');
  return (
    <li>
      <Link
        to={`/projects/replies/${reply.id}`}
        className="block focus:outline-none focus-visible:ring-2 focus-visible:ring-orange"
      >
        {isMobile ? (
          /* Mobile layout — stacked. Tone + intent + time wrap onto a
             second line under the from/subject pair. */
          <div className="flex items-start gap-3 px-4 py-3 border-b-[1.5px] border-line last:border-b-0 hover:bg-cream-warm transition-colors cursor-pointer min-h-11">
            <div
              className="w-10 h-10 rounded-full flex-none grid place-items-center font-serif font-bold text-[13px] text-cream border-[1.5px] border-charcoal mt-0.5"
              style={{ backgroundColor: color }}
            >
              {initials}
            </div>
            <div className="flex-1 min-w-0 space-y-1">
              <div className="font-medium text-[13px] text-charcoal truncate">
                {reply.fromEmail}
              </div>
              <div className="font-serif text-[15px] text-charcoal truncate [font-variation-settings:'opsz'_14,'SOFT'_30]">
                {reply.subject ?? reply.fromEmail}
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-1">
                {reply.tone !== null && <TonePill tone={reply.tone} />}
                <IntentChip intent={reply.intent ?? null} />
                <span className="font-mono text-[11px] text-charcoal-soft whitespace-nowrap">
                  {formatReceivedAt(reply.receivedAt)}
                </span>
              </div>
            </div>
          </div>
        ) : (
          /* Desktop layout — 5-col grid preserved. */
          <div
            className="grid gap-4 px-5 py-4 items-center border-b-[1.5px] border-line last:border-b-0 hover:bg-cream-warm transition-colors cursor-pointer"
            style={{ gridTemplateColumns: '44px 1fr 96px 140px 110px' }}
          >
            {/* Avatar */}
            <div
              className="w-11 h-11 rounded-full flex-none grid place-items-center font-serif font-bold text-[14px] text-cream border-[1.5px] border-charcoal"
              style={{ backgroundColor: color }}
            >
              {initials}
            </div>

            {/* Name + subject */}
            <div className="min-w-0">
              <div className="font-medium text-[14px] text-charcoal truncate">
                {reply.fromEmail}
              </div>
              <div className="font-serif text-[15px] text-charcoal truncate mt-0.5 [font-variation-settings:'opsz'_14,'SOFT'_30]">
                {reply.subject ?? reply.fromEmail}
              </div>
            </div>

            {/* Tone chip — proper Pill matching Intent chip style; legacy color
                classes still available via toneBadgeClass for the reply-detail
                import. */}
            {reply.tone !== null ? <TonePill tone={reply.tone} /> : <span />}

            {/* Intent chip */}
            <IntentChip intent={reply.intent ?? null} />

            {/* Time */}
            <span className="font-mono text-[12px] text-charcoal-soft whitespace-nowrap">
              {formatReceivedAt(reply.receivedAt)}
            </span>
          </div>
        )}
      </Link>
    </li>
  );
}

// ─── Skeleton ─────────────────────────────────────────────────────────────────
// Mirrors the loaded replies table: SectionHead + filter strip + a card with
// 6 rows whose columns match the live grid (44px avatar / flex name+subject /
// 96px tone / 140px intent / 110px time).

function RepliesRowSkeleton() {
  return (
    <li
      className="grid gap-4 px-5 py-4 items-center border-b-[1.5px] border-line last:border-b-0"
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
    </li>
  );
}

function RepliesSkeleton() {
  // Skeleton-parity rule (founder feedback 2026-05-26): only mask
  // backend-loaded data (rows). Eyebrow, heading (static fallback
  // string), sub, and the real filter controls render as real text
  // and components during loading.
  return (
    <div className="py-12 px-8 lg:px-12 space-y-8" aria-busy="true" aria-label="Loading replies">
      <SectionHead
        eyebrow="Replies"
        heading="Replies"
        sub="Inbound replies are tone-classified before they touch your inbox. The AI never replies for you — it just lights the path."
      />

      {/* Filter strip — render the real Select + Input controls so the
          founder sees identical chrome at cold-start. They're disabled
          while data loads; the loaded variant re-mounts them with live
          values + handlers. */}
      <div className="flex flex-wrap items-center gap-2 md:gap-3">
        <div className="w-1/2 sm:w-44 md:w-44">
          <Select value="all" disabled>
            <SelectTrigger aria-label="Filter by tone">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TONE_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex-1 sm:flex-none sm:w-48 md:w-48">
          <Select value="all" disabled>
            <SelectTrigger aria-label="Filter by intent">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {INTENT_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="w-full sm:flex-1 sm:min-w-[220px] sm:max-w-[400px]">
          <Input
            type="search"
            value=""
            readOnly
            disabled
            placeholder="Search by sender, subject, or body"
            aria-label="Search replies"
            className="h-11 md:h-10"
          />
        </div>
      </div>

      <div className="border-[1.5px] border-charcoal rounded-card overflow-hidden">
        {/* Column headers render real text — they're hard-coded labels,
            never data. Mirrors the loaded-state header row exactly. */}
        <div
          className="grid gap-4 px-5 py-2.5 bg-cream-warm border-b-[1.5px] border-charcoal text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft"
          style={{ gridTemplateColumns: '44px 1fr 96px 140px 110px' }}
        >
          <span />
          <span>From / subject</span>
          <span>Tone</span>
          <span>Intent</span>
          <span>Received</span>
        </div>
        <ul className="list-none m-0 p-0">
          {Array.from({ length: 6 }).map((_, i) => (
            <RepliesRowSkeleton key={i} />
          ))}
        </ul>
      </div>
    </div>
  );
}

interface RepliesCache {
  data: Reply[];
  total: number;
}

function repliesCacheKey(projectId: string, intent: string, tone: string, search: string): string {
  return `replies.${projectId}.${intent}.${tone}.${search}`;
}

export function Replies() {
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  const [intentFilter, setIntentFilter] = useState<ReplyIntent | 'all'>('all');
  const [toneFilter, setToneFilter] = useState<'all' | 'positive' | 'neutral' | 'negative'>('all');
  // searchInput is what the user types; debouncedSearch is what we actually
  // hit the API with. Keeping them separate avoids a network round-trip on
  // every keystroke.
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  // SWR-style cache seed: hydrate from the last result we have for this
  // exact filter combination so tab switches and back-navigation paint
  // instantly. The fetch still fires on mount; it just doesn't blank
  // the page first.
  const initialCache = projectId
    ? (readCache<RepliesCache>(
        repliesCacheKey(projectId, intentFilter, toneFilter, debouncedSearch),
      ) ?? null)
    : null;
  const [replyList, setReplyList] = useState<Reply[]>(initialCache?.data ?? []);
  const [total, setTotal] = useState(initialCache?.total ?? 0);
  const [loading, setLoading] = useState(initialCache === null);
  const [error, setError] = useState<string | null>(null);
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);

  async function fetchReplies(
    id: string,
    intent: ReplyIntent | 'all',
    tone: 'all' | 'positive' | 'neutral' | 'negative',
    search: string,
  ) {
    try {
      const opts: { limit: number; intent?: string; tone?: string; search?: string } = {
        limit: 50,
      };
      if (intent !== 'all') opts.intent = intent;
      if (tone !== 'all') opts.tone = tone;
      if (search.trim().length > 0) opts.search = search.trim();
      const result = await listReplies(id, opts);
      setReplyList(result.data);
      setTotal(result.meta.pagination.total);
      writeCache<RepliesCache>(repliesCacheKey(id, intent, tone, search), {
        data: result.data,
        total: result.meta.pagination.total,
      });
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load replies');
    } finally {
      setLoading(false);
    }
  }

  // Debounce the search input — only fire the fetch effect when the user has
  // paused typing for SEARCH_DEBOUNCE_MS.
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (!projectId) {
      setLoading(false);
      setError('No active project selected. Go to Projects and select one.');
      return;
    }

    // Re-seed from cache when the filter combination changes — cached
    // value for THIS exact combo paints immediately while the fresh
    // fetch runs in the background. Cold combos fall back to the
    // skeleton until the fetch lands.
    const cached = readCache<RepliesCache>(
      repliesCacheKey(projectId, intentFilter, toneFilter, debouncedSearch),
    );
    if (cached !== null) {
      setReplyList(cached.data);
      setTotal(cached.total);
      setLoading(false);
    } else {
      setLoading(true);
    }

    void fetchReplies(projectId, intentFilter, toneFilter, debouncedSearch);

    pollingRef.current = setInterval(() => {
      void fetchReplies(projectId, intentFilter, toneFilter, debouncedSearch);
    }, POLL_INTERVAL_MS);

    return () => {
      if (pollingRef.current !== null) clearInterval(pollingRef.current);
    };
  }, [projectId, intentFilter, toneFilter, debouncedSearch]);

  if (loading) {
    return <RepliesSkeleton />;
  }

  return (
    <div className="py-6 px-4 md:py-12 md:px-8 lg:px-12 space-y-6 md:space-y-8">
      <SectionHead
        eyebrow="Replies"
        heading={
          <>
            {total > 0 ? (
              <>
                {total} {total === 1 ? 'reply' : 'replies'} in the <em>thread</em>
              </>
            ) : (
              <>
                Inbox is <em>quiet</em>
              </>
            )}
          </>
        }
        sub="Inbound replies are tone-classified before they touch your inbox. The AI never replies for you — it just lights the path."
      />

      {/* Filters — tone + intent dropdowns and a debounced free-text search.
          All three filters are AND-combined on the backend. Clear button
          appears when any non-default filter is active so the founder can
          reset back to the full inbox in one click.

          At <md the search input is also sticky at the top of the scrolling
          surface so it stays reachable while the founder scrolls the reply
          list. The two select pills sit on the row above it. */}
      <div className="flex flex-wrap items-center gap-2 md:gap-3 sticky top-0 z-10 -mx-4 px-4 py-2 bg-cream md:static md:mx-0 md:px-0 md:py-0 md:bg-transparent">
        <div className="w-1/2 sm:w-44 md:w-44">
          <Select value={toneFilter} onValueChange={(v) => setToneFilter(v as typeof toneFilter)}>
            <SelectTrigger aria-label="Filter by tone">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TONE_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex-1 sm:flex-none sm:w-48 md:w-48">
          <Select
            value={intentFilter}
            onValueChange={(v) => setIntentFilter(v as ReplyIntent | 'all')}
          >
            <SelectTrigger aria-label="Filter by intent">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {INTENT_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="w-full sm:flex-1 sm:min-w-[220px] sm:max-w-[400px]">
          <Input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by sender, subject, or body"
            aria-label="Search replies"
            className="h-11 md:h-10"
          />
        </div>

        {(toneFilter !== 'all' || intentFilter !== 'all' || searchInput !== '') && (
          <button
            type="button"
            onClick={() => {
              setToneFilter('all');
              setIntentFilter('all');
              setSearchInput('');
            }}
            className="font-mono text-[11px] uppercase tracking-[0.12em] text-teal-deep hover:opacity-70 min-h-11 md:min-h-0 px-2"
            aria-label="Clear all filters"
          >
            Clear
          </button>
        )}
      </div>

      {error && (
        <p className="text-sm text-rust" role="alert">
          {error}
        </p>
      )}

      {!error && replyList.length === 0 && (
        <EmptyCard
          heading={
            toneFilter !== 'all' || intentFilter !== 'all' || debouncedSearch !== '' ? (
              <>No replies match these filters.</>
            ) : (
              <>No replies yet.</>
            )
          }
          description={
            toneFilter !== 'all' || intentFilter !== 'all' || debouncedSearch !== ''
              ? 'Try clearing the tone, intent, or search filter to see the full inbox.'
              : "When customers reply to your AI-drafted emails they'll appear here, tone-classified and ready for your review."
          }
        />
      )}

      {replyList.length > 0 && (
        <div className="border-[1.5px] border-charcoal rounded-card overflow-hidden">
          {/* Column headers — desktop only. The stacked mobile card layout
              implies the same column meaning without an explicit header
              row, and the 5-column header grid would overflow at 360px. */}
          <div
            className="hidden md:grid gap-4 px-5 py-2.5 bg-cream-warm border-b-[1.5px] border-charcoal text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft"
            style={{ gridTemplateColumns: '44px 1fr 96px 140px 110px' }}
          >
            <span />
            <span>From / Subject</span>
            <span>Tone</span>
            <span>Intent</span>
            <span>Received</span>
          </div>

          <ul className="list-none m-0 p-0">
            {replyList.map((reply) => (
              <ReplyRow key={reply.id} reply={reply} />
            ))}
          </ul>
        </div>
      )}

      {total > replyList.length && (
        <p className="text-xs text-charcoal-soft text-center font-mono">
          Showing {replyList.length} of {total}
        </p>
      )}
    </div>
  );
}
