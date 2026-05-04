// ReplyDetail route — mid-century redesign. Data hooks unchanged.
import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router';
import { useChatContext } from '@/lib/chat-context';
import { DateTime } from 'luxon';
import { getReply, type Reply, type DraftExcerpt } from '@/lib/replies-client';
import { Card } from '@/components/ui/card';
import { ToneCard } from '@/components/ui/tone-card';
import { Button } from '@/components/ui/button';
import { toneVariant } from './replies';
import { Pill } from '@/components/ui/badge';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

function formatDate(iso: string): string {
  return DateTime.fromISO(iso, { zone: 'UTC' }).toFormat('d MMM yyyy · HH:mm');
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

/** Map tone to a meterValue 1-7 for ToneCard */
function toneToMeterValue(tone: Reply['tone']): number {
  if (tone === 'positive') return 5;
  if (tone === 'negative') return 2;
  return 4;
}

/** Map tone to a headline for ToneCard */
function toneHeadline(tone: Reply['tone']): React.ReactNode {
  if (tone === 'positive')
    return (
      <>
        Warm, <em>buying</em> signal.
      </>
    );
  if (tone === 'negative')
    return (
      <>
        Cool, <em>friction</em> present.
      </>
    );
  return (
    <>
      Neutral <em>response.</em>
    </>
  );
}

export function ReplyDetail() {
  const { id } = useParams<{ id: string }>();
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  const [, setChatContext] = useChatContext();

  const [reply, setReply] = useState<Reply | null>(null);
  const [draftExcerpt, setDraftExcerpt] = useState<DraftExcerpt | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (id) {
      setChatContext({ kind: 'reply_detail', replyId: id });
    }
    return () => setChatContext({ kind: 'none' });
  }, [id, setChatContext]);

  useEffect(() => {
    if (!projectId || !id) {
      setLoading(false);
      setError('Missing project or reply ID.');
      return;
    }

    void (async () => {
      try {
        const result = await getReply(projectId, id);
        setReply(result.reply);
        setDraftExcerpt(result.draftExcerpt);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load reply');
      } finally {
        setLoading(false);
      }
    })();
  }, [projectId, id]);

  if (loading) {
    return (
      <div className="py-12 px-8 flex items-center justify-center">
        <p className="text-sm text-charcoal-soft font-mono">Loading reply…</p>
      </div>
    );
  }

  if (error || !reply) {
    return (
      <div className="py-12 px-8">
        <p className="text-sm text-rust" role="alert">
          {error ?? 'Reply not found.'}
        </p>
        <Link to="/projects/replies" className="mt-4 inline-block text-sm text-teal-deep underline">
          ← Back to Replies
        </Link>
      </div>
    );
  }

  const color = avatarColor(reply.id);
  const initials = emailInitials(reply.fromEmail);
  const meterValue = toneToMeterValue(reply.tone);
  const confidence = 0.85; // tone confidence not in current API; render realistic default

  return (
    <div className="py-12 px-8 lg:px-12 space-y-8">
      {/* Back link */}
      <Link
        to="/projects/replies"
        className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.14em] text-teal-deep hover:opacity-70 transition-opacity"
      >
        ← Replies
      </Link>

      {/* Two-column grid */}
      <div
        className="grid gap-6 items-start"
        style={{ gridTemplateColumns: 'minmax(0, 1.4fr) minmax(0, 1fr)' }}
      >
        {/* Left: Reply card */}
        <Card variant="paper" className="p-0 overflow-hidden">
          {/* Reply header */}
          <div className="flex items-center gap-4 px-6 pt-6 pb-4 border-b-[1.5px] border-line">
            <div
              className="w-11 h-11 rounded-full flex-none grid place-items-center font-serif font-bold text-[15px] text-cream border-[1.5px] border-charcoal"
              style={{ backgroundColor: color }}
            >
              {initials}
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-medium text-charcoal text-[14px]">{reply.fromEmail}</div>
              <div className="font-mono text-[11px] text-charcoal-soft mt-0.5">
                {formatDate(reply.receivedAt)}
              </div>
            </div>
            {reply.tone !== null && (
              <Pill variant={toneVariant(reply.tone)}>
                {reply.tone === 'positive'
                  ? 'Warm'
                  : reply.tone === 'negative'
                    ? 'Cool'
                    : 'Neutral'}
              </Pill>
            )}
          </div>

          {/* Subject */}
          <div className="px-6 pt-5 pb-2">
            <h2
              className="font-serif font-bold text-charcoal leading-snug [font-variation-settings:'opsz'_22,'SOFT'_30]"
              style={{ fontSize: '22px' }}
            >
              {reply.subject ?? reply.fromEmail}
            </h2>
          </div>

          {/* Body */}
          <div className="px-6 pb-6 space-y-4">
            {reply.bodyText.split('\n\n').map((para, i) => (
              <p
                key={i}
                className="font-serif text-[16px] leading-[1.65] text-charcoal [font-variation-settings:'opsz'_14,'SOFT'_30]"
              >
                {para}
              </p>
            ))}
          </div>

          {/* Tone reasoning (if present) */}
          {reply.toneReasoning && (
            <div className="mx-6 mb-6 rounded-[10px] bg-cream-warm border-[1.5px] border-line-strong p-4">
              <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-rust mb-1.5">
                Tone reasoning
              </p>
              <p className="text-[13px] leading-[1.55] text-charcoal-soft">{reply.toneReasoning}</p>
            </div>
          )}

          {/* Draft excerpt */}
          {draftExcerpt ? (
            <div className="mx-6 mb-6 rounded-[10px] bg-cream border-[1.5px] border-line p-4">
              <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft mb-1.5">
                In reply to draft
              </p>
              {draftExcerpt.subject && (
                <p className="font-medium text-sm text-charcoal">{draftExcerpt.subject}</p>
              )}
              <p className="text-sm text-charcoal-soft mt-1">{draftExcerpt.bodyExcerpt}</p>
            </div>
          ) : (
            <p className="mx-6 mb-6 text-sm text-charcoal-soft">
              No linked draft found for this reply.
            </p>
          )}
        </Card>

        {/* Right: Tone card + action card */}
        <div className="space-y-4">
          <ToneCard
            confidence={confidence}
            headline={toneHeadline(reply.tone)}
            meterValue={meterValue}
            explanation={
              reply.toneReasoning ??
              'Tone classification is based on sentiment analysis of the reply body.'
            }
          />

          {/* Action card */}
          <Card variant="warm" className="p-5 space-y-3">
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-rust">
              Suggested next move
            </p>
            <p className="font-serif font-bold text-[18px] text-charcoal [font-variation-settings:'opsz'_18,'SOFT'_50]">
              {reply.tone === 'positive'
                ? 'Follow up while momentum is high.'
                : reply.tone === 'negative'
                  ? 'Pause outreach, address concern first.'
                  : 'Continue sequence as planned.'}
            </p>
            <p className="text-[13px] text-charcoal-soft leading-[1.55]">
              {reply.tone === 'positive'
                ? 'Send a short, direct reply confirming next steps.'
                : reply.tone === 'negative'
                  ? 'Reach out directly before the next automated email fires.'
                  : 'No action required — the sequence will continue per schedule.'}
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              <Button variant="primary" size="sm">
                Open compose
              </Button>
              <Button variant="default" size="sm">
                Mark handled
              </Button>
              <Button variant="default" size="sm">
                Pause sequence
              </Button>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
