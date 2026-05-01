// Replies route — mid-century redesign. Polling and data hooks unchanged.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { DateTime } from 'luxon';
import { listReplies, type Reply } from '@/lib/replies-client';
import { SectionHead } from '@/components/ui/section-head';
import { EmptyCard } from '@/components/ui/empty-card';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';
const POLL_INTERVAL_MS = 10_000;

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

function ReplyRow({ reply }: { reply: Reply }) {
  const color = avatarColor(reply.id);
  const initials = emailInitials(reply.fromEmail);
  return (
    <li>
      <Link
        to={`/projects/replies/${reply.id}`}
        className="block focus:outline-none focus-visible:ring-2 focus-visible:ring-orange"
      >
        <div
          className="grid gap-4 px-5 py-4 items-center border-b-[1.5px] border-line last:border-b-0 hover:bg-cream-warm transition-colors cursor-pointer"
          style={{ gridTemplateColumns: '44px 1fr auto auto' }}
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
            <div className="font-medium text-[14px] text-charcoal truncate">{reply.fromEmail}</div>
            <div className="font-serif text-[15px] text-charcoal truncate mt-0.5 [font-variation-settings:'opsz'_14,'SOFT'_30]">
              {reply.subject ?? reply.fromEmail}
            </div>
          </div>

          {/* Tone chip — raw API tone value with legacy color classes for test compatibility */}
          {reply.tone !== null ? (
            <span className={toneBadgeClass(reply.tone)}>{reply.tone}</span>
          ) : (
            <span />
          )}

          {/* Time */}
          <span className="font-mono text-[12px] text-charcoal-soft whitespace-nowrap">
            {formatReceivedAt(reply.receivedAt)}
          </span>
        </div>
      </Link>
    </li>
  );
}

export function Replies() {
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  const [replyList, setReplyList] = useState<Reply[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);

  async function fetchReplies(id: string) {
    try {
      const result = await listReplies(id, { limit: 50 });
      setReplyList(result.data);
      setTotal(result.meta.pagination.total);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load replies');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!projectId) {
      setLoading(false);
      setError('No active project selected. Go to Projects and select one.');
      return;
    }

    void fetchReplies(projectId);

    pollingRef.current = setInterval(() => {
      void fetchReplies(projectId);
    }, POLL_INTERVAL_MS);

    return () => {
      if (pollingRef.current !== null) clearInterval(pollingRef.current);
    };
  }, [projectId]);

  if (loading) {
    return (
      <div className="py-12 px-8 flex items-center justify-center">
        <p className="text-sm text-charcoal-soft font-mono">Loading replies…</p>
      </div>
    );
  }

  return (
    <div className="py-12 px-8 lg:px-12 space-y-8 max-w-[1280px]">
      <SectionHead
        eyebrow="§ 02 — Replies"
        heading={
          <>
            {total > 0 ? (
              <>
                {total} {total === 1 ? 'reply' : 'replies'} in the <em>thread</em>.
              </>
            ) : (
              <>
                Inbox is <em>quiet</em>.
              </>
            )}
          </>
        }
        sub="Inbound replies are tone-classified before they touch your inbox. The AI never replies for you — it just lights the path."
      />

      {error && (
        <p className="text-sm text-rust" role="alert">
          {error}
        </p>
      )}

      {!error && replyList.length === 0 && (
        <EmptyCard
          heading={<>No replies yet.</>}
          description="When customers reply to your AI-drafted emails they'll appear here, tone-classified and ready for your review."
        />
      )}

      {replyList.length > 0 && (
        <div className="border-[1.5px] border-charcoal rounded-card overflow-hidden">
          {/* Column headers */}
          <div
            className="grid px-5 py-2.5 bg-cream-warm border-b-[1.5px] border-charcoal text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft"
            style={{ gridTemplateColumns: '44px 1fr auto auto' }}
          >
            <span />
            <span>From / Subject</span>
            <span>Tone</span>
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
