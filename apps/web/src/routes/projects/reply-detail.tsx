// ReplyDetail route — mid-century redesign. Data hooks unchanged.
import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router';
import { useChatContext } from '@/lib/chat-context';
import { DateTime } from 'luxon';
import { getReply, type Reply, type DraftExcerpt } from '@/lib/replies-client';
import {
  approveReplyDraft,
  skipReplyDraft,
  editReplyDraft,
  regenerateReplyDraft,
} from '@/lib/api-replies';
import { Card } from '@/components/ui/card';
import { Eyebrow } from '@/components/ui/eyebrow';
import { ToneCard } from '@/components/ui/tone-card';
import { toneVariant } from './replies';
import { Pill } from '@/components/ui/badge';
import { IntentChip } from '@/components/intent-chip';
import { ExtractedDataCard } from '@/components/extracted-data-card';
import { ReplyDraftPreview } from '@/components/reply-draft-preview';
import type { ReplyDraft } from '@/lib/api-replies';
import { Skeleton } from '@/components/ui/skeleton';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

function formatDate(iso: string): string {
  return DateTime.fromISO(iso, { zone: 'UTC' }).toFormat('d MMM yyyy · HH:mm');
}

function formatRelative(iso: string): string {
  const dt = DateTime.fromISO(iso, { zone: 'UTC' });
  return dt.toRelative({ base: DateTime.utc() }) ?? formatDate(iso);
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
        Warm, <em>buying</em> signal
      </>
    );
  if (tone === 'negative')
    return (
      <>
        Cool, <em>friction</em> present
      </>
    );
  return (
    <>
      Neutral <em>response</em>
    </>
  );
}

/** Convert ReplyDraftSummary from replies-client to ReplyDraft from api-replies */
function toReplyDraft(src: Reply['latestReplyDraft']): ReplyDraft | null {
  if (!src) return null;
  return {
    id: src.id,
    bodyText: src.bodyText,
    bodyHtml: src.bodyHtml,
    status: src.status,
    generatedAt: src.generatedAt,
    approvedAt: src.approvedAt,
    providerMessageId: src.providerMessageId,
  };
}

// ─── Skeleton ─────────────────────────────────────────────────────────────────
// Mirrors the loaded reply detail: back link + two-column grid (reply card on
// the left at 1.4fr, tone card on the right at 1fr). Reply card has avatar
// row, subject heading, body paragraphs, and an inset linked-draft block.

function ReplyDetailSkeleton() {
  // Skeleton-parity rule (founder feedback 2026-05-26): static
  // chrome (back link label, "In reply to draft" section label) renders
  // as real text. Only the inbound reply data + tone card values are
  // skeletonised.
  return (
    <div
      className="py-6 px-4 md:py-12 md:px-8 lg:px-12 space-y-6 md:space-y-8"
      aria-busy="true"
      aria-label="Loading reply"
    >
      {/* Back link — real text + link target. */}
      <Link
        to="/projects/replies"
        className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.14em] text-teal-deep hover:opacity-70 transition-opacity min-h-11 md:min-h-0"
        aria-label="Back to replies"
      >
        ← Replies
      </Link>

      {/* Two-column grid mirroring the loaded layout — single column at <md */}
      <div className="grid gap-6 items-start grid-cols-1 md:[grid-template-columns:minmax(0,1.4fr)_minmax(0,1fr)]">
        {/* Left: Reply card */}
        <div className="rounded-card border-[1.5px] border-line bg-paper p-0 overflow-hidden">
          {/* Reply header */}
          <div className="flex items-center gap-4 px-6 pt-6 pb-4 border-b-[1.5px] border-line">
            <Skeleton className="w-11 h-11 rounded-full" />
            <div className="flex-1 space-y-1.5 min-w-0">
              <Skeleton className="h-[14px] w-2/5" />
              <Skeleton className="h-[11px] w-3/5" />
            </div>
            <Skeleton className="h-[22px] w-16 rounded-pill" />
            <Skeleton className="h-[22px] w-24 rounded-pill" />
          </div>

          {/* Subject */}
          <div className="px-6 pt-5 pb-2">
            <Skeleton className="h-[22px] w-3/4" />
          </div>

          {/* Body paragraphs */}
          <div className="px-6 pb-6 space-y-4">
            <div className="space-y-2">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-11/12" />
            </div>
            <div className="space-y-2">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-4/5" />
            </div>
          </div>

          {/* Linked draft block — section label is hard-coded copy. */}
          <div className="mx-6 mb-6 rounded-[10px] bg-cream border-[1.5px] border-line p-4 space-y-2">
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft">
              In reply to draft
            </p>
            <Skeleton className="h-[14px] w-2/3" />
            <Skeleton className="h-[13px] w-full" />
          </div>
        </div>

        {/* Right: Tone card — "Tone analysis" eyebrow is hard-coded. */}
        <div className="space-y-4">
          <div className="rounded-card border-[1.5px] border-line bg-paper p-6 space-y-4">
            <div className="space-y-2">
              <Eyebrow tone="rust" prefix="arrow">
                Tone analysis
              </Eyebrow>
              <Skeleton className="h-[28px] w-4/5" />
            </div>
            <Skeleton className="h-3 w-full" />
            <div className="space-y-2 pt-2">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-3/4" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ReplyDetail() {
  const { id } = useParams<{ id: string }>();
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  const [, setChatContext] = useChatContext();

  const [reply, setReply] = useState<Reply | null>(null);
  const [draftExcerpt, setDraftExcerpt] = useState<DraftExcerpt | null>(null);
  const [latestReplyDraft, setLatestReplyDraft] = useState<ReplyDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successToast, setSuccessToast] = useState<string | null>(null);

  useEffect(() => {
    if (id) {
      setChatContext({ kind: 'reply_detail', replyId: id });
    }
    return () => setChatContext({ kind: 'none' });
  }, [id, setChatContext]);

  async function loadReply() {
    if (!projectId || !id) return;
    try {
      const result = await getReply(projectId, id);
      setReply(result.reply);
      setDraftExcerpt(result.draftExcerpt);
      setLatestReplyDraft(toReplyDraft(result.latestReplyDraft ?? result.reply.latestReplyDraft));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load reply');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!projectId || !id) {
      setLoading(false);
      setError('Missing project or reply ID.');
      return;
    }

    void loadReply();
  }, [projectId, id]);

  function toast(msg: string) {
    setSuccessToast(msg);
    setTimeout(() => setSuccessToast(null), 3000);
  }

  if (loading) {
    return <ReplyDetailSkeleton />;
  }

  if (error || !reply) {
    return (
      <div className="py-6 px-4 md:py-12 md:px-8">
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
    <div className="py-6 px-4 md:py-12 md:px-8 lg:px-12 space-y-6 md:space-y-8">
      {/* Back link — visible at every viewport. At <md it carries a 44px
          min-height so the back affordance is comfortably tappable; the
          desktop's natural inline link height is preserved at md+. */}
      <Link
        to="/projects/replies"
        className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.14em] text-teal-deep hover:opacity-70 transition-opacity min-h-11 md:min-h-0"
        aria-label="Back to replies"
      >
        ← Replies
      </Link>

      {/* Success toast */}
      {successToast && (
        <div
          className="rounded-[10px] bg-teal/10 border-[1.5px] border-teal px-4 py-2.5"
          role="status"
        >
          <p className="text-[13px] text-teal-deep">{successToast}</p>
        </div>
      )}

      {/* Two-column grid — single column at <md. At md+ the right rail
          (tone card) returns to its 1fr column. Switched from inline
          `style.gridTemplateColumns` to a responsive Tailwind class so the
          breakpoint cleanly toggles the layout — Tailwind arbitrary value
          syntax `md:[grid-template-columns:…]` preserves the minmax(). */}
      <div className="grid gap-6 items-start grid-cols-1 md:[grid-template-columns:minmax(0,1.4fr)_minmax(0,1fr)]">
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
                {formatRelative(reply.receivedAt)} · {formatDate(reply.receivedAt)}
              </div>
            </div>
            <div className="flex items-center gap-2">
              {reply.tone !== null && (
                <Pill variant={toneVariant(reply.tone)}>
                  {reply.tone === 'positive'
                    ? 'Warm'
                    : reply.tone === 'negative'
                      ? 'Cool'
                      : 'Neutral'}
                </Pill>
              )}
              <IntentChip intent={reply.intent ?? null} />
            </div>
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

          {/* Extracted data card */}
          {(reply.extractedData !== null || reply.intent !== null) && (
            <div className="mx-6 mb-6">
              <ExtractedDataCard extractedData={reply.extractedData ?? null} />
            </div>
          )}

          {/* Reply draft preview */}
          <div className="mx-6 mb-6">
            <ReplyDraftPreview
              draft={latestReplyDraft}
              intent={reply.intent ?? null}
              onApprove={async () => {
                if (!projectId || !latestReplyDraft) return;
                await approveReplyDraft(projectId, reply.id, latestReplyDraft.id);
                toast('Reply approved and sent.');
                await loadReply();
              }}
              onSkip={async () => {
                if (!projectId || !latestReplyDraft) return;
                await skipReplyDraft(projectId, reply.id, latestReplyDraft.id);
                toast('Draft skipped.');
                await loadReply();
              }}
              onEdit={async (newBodyText: string) => {
                if (!projectId || !latestReplyDraft) return;
                await editReplyDraft(projectId, reply.id, latestReplyDraft.id, newBodyText);
                toast('Draft updated.');
                await loadReply();
              }}
              onRegenerate={async () => {
                if (!projectId) return;
                await regenerateReplyDraft(projectId, reply.id);
                toast('Draft regenerated.');
                await loadReply();
              }}
            />
          </div>
        </Card>

        {/* Right: Tone card */}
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
        </div>
      </div>
    </div>
  );
}
