/**
 * ReplyDraftPreview — renders the latest ReplyDraft with action buttons.
 *
 * States:
 *   pending    — bodyText block + [Edit] [Approve & Send] [Skip] [Regenerate].
 *   approved   — bodyText + "Sent at <approvedAt>" badge; only [Regenerate].
 *   skipped    — bodyText + "Skipped" badge; only [Regenerate].
 *   superseded — small note; no action buttons shown.
 *
 * Special intent banners (no action buttons):
 *   unsubscribe_intent → "Auto-suppressed; no reply suggested".
 *   out_of_office      → "User out of office; re-evaluate later".
 *
 * Edit mode — clicking [Edit] swaps bodyText for a <textarea> pre-filled.
 *   [Save] calls onEdit(value). [Cancel] reverts.
 *
 * In-flight: all buttons disabled while a callback runs.
 * Date rendering via date-utils.ts (Luxon).
 */
import { useState } from 'react';
import { DateTime } from 'luxon';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import type { ReplyDraft, ReplyIntent } from '@/lib/api-replies';

// ── Props ─────────────────────────────────────────────────────────────────────

interface Props {
  draft: ReplyDraft | null;
  intent: ReplyIntent | null;
  onApprove: () => Promise<void>;
  onSkip: () => Promise<void>;
  onEdit: (newBodyText: string) => Promise<void>;
  onRegenerate: () => Promise<void>;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatSentAt(iso: string | null): string {
  if (!iso) return '';
  return DateTime.fromISO(iso, { zone: 'UTC' }).toFormat('d MMM yyyy · HH:mm');
}

// ── Component ─────────────────────────────────────────────────────────────────

export function ReplyDraftPreview({
  draft,
  intent,
  onApprove,
  onSkip,
  onEdit,
  onRegenerate,
}: Props) {
  const [inflight, setInflight] = useState<string | null>(null); // key of running action
  const [editMode, setEditMode] = useState(false);
  const [editValue, setEditValue] = useState('');
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const busy = inflight !== null;

  async function run(key: string, fn: () => Promise<void>) {
    setInflight(key);
    setSuccessMessage(null);
    setErrorMessage(null);
    try {
      await fn();
      if (key === 'approve') setSuccessMessage('Reply approved and sent.');
      if (key === 'skip') setSuccessMessage('Draft skipped.');
      if (key === 'save') {
        setEditMode(false);
        setSuccessMessage('Draft updated.');
      }
      if (key === 'regenerate') setSuccessMessage('Regenerating draft…');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setInflight(null);
    }
  }

  // ── Intent banners ────────────────────────────────────────────────────────

  if (intent === 'unsubscribe_intent') {
    return (
      <div
        className="rounded-[10px] border-[1.5px] border-red-300 bg-red-50 p-4 space-y-1"
        role="status"
        aria-label="Auto-suppressed"
      >
        <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-red-700">
          Auto-suppressed
        </p>
        <p className="text-[13px] text-red-800">Auto-suppressed; no reply suggested.</p>
      </div>
    );
  }

  if (intent === 'out_of_office') {
    return (
      <div
        className="rounded-[10px] border-[1.5px] border-amber-300 bg-amber-50 p-4 space-y-1"
        role="status"
        aria-label="Out of office"
      >
        <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-amber-700">
          Out of office
        </p>
        <p className="text-[13px] text-amber-800">User out of office; re-evaluate later.</p>
      </div>
    );
  }

  // ── No draft at all ───────────────────────────────────────────────────────

  if (!draft) {
    return (
      <div className="rounded-[10px] border-[1.5px] border-line bg-cream-warm p-4 space-y-3">
        <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-charcoal-soft">
          Reply draft
        </p>
        <p className="text-[13px] text-charcoal-soft">No reply draft generated yet.</p>
        <Button
          variant="default"
          size="sm"
          onClick={() => void run('regenerate', onRegenerate)}
          disabled={busy}
          aria-label="Generate draft"
        >
          {inflight === 'regenerate' ? 'Generating…' : 'Generate draft'}
        </Button>
        {errorMessage && (
          <p className="text-[12px] text-rust" role="alert">
            {errorMessage}
          </p>
        )}
      </div>
    );
  }

  // ── Superseded ────────────────────────────────────────────────────────────

  if (draft.status === 'superseded') {
    return (
      <div className="rounded-[10px] border-[1.5px] border-line bg-cream-warm p-4">
        <p className="text-[12px] text-charcoal-soft italic">Superseded — see latest below.</p>
      </div>
    );
  }

  // ── Approved ──────────────────────────────────────────────────────────────

  if (draft.status === 'approved') {
    return (
      <div className="rounded-[10px] border-[1.5px] border-teal bg-teal/5 p-4 space-y-3">
        <div className="flex items-center gap-2">
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-teal-deep">
            Reply draft
          </p>
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-teal/20 text-teal-deep border border-teal/40 whitespace-nowrap">
            Sent {draft.approvedAt ? formatSentAt(draft.approvedAt) : ''}
          </span>
        </div>
        <pre className="font-mono text-[12px] leading-[1.6] text-charcoal-soft whitespace-pre-wrap opacity-70">
          {draft.bodyText}
        </pre>
        <Button
          variant="default"
          size="sm"
          onClick={() => void run('regenerate', onRegenerate)}
          disabled={busy}
          aria-label="Regenerate draft"
        >
          {inflight === 'regenerate' ? 'Regenerating…' : 'Regenerate draft'}
        </Button>
        {errorMessage && (
          <p className="text-[12px] text-rust" role="alert">
            {errorMessage}
          </p>
        )}
        {successMessage && (
          <p className="text-[12px] text-teal-deep" role="status">
            {successMessage}
          </p>
        )}
      </div>
    );
  }

  // ── Skipped ───────────────────────────────────────────────────────────────

  if (draft.status === 'skipped') {
    return (
      <div className="rounded-[10px] border-[1.5px] border-line-strong bg-cream-warm p-4 space-y-3">
        <div className="flex items-center gap-2">
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-charcoal-soft">
            Reply draft
          </p>
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-gray-100 text-gray-600 border border-gray-300 whitespace-nowrap">
            Skipped
          </span>
        </div>
        <pre className="font-mono text-[12px] leading-[1.6] text-charcoal-soft whitespace-pre-wrap opacity-70">
          {draft.bodyText}
        </pre>
        <Button
          variant="default"
          size="sm"
          onClick={() => void run('regenerate', onRegenerate)}
          disabled={busy}
          aria-label="Regenerate draft"
        >
          {inflight === 'regenerate' ? 'Regenerating…' : 'Regenerate draft'}
        </Button>
        {errorMessage && (
          <p className="text-[12px] text-rust" role="alert">
            {errorMessage}
          </p>
        )}
        {successMessage && (
          <p className="text-[12px] text-teal-deep" role="status">
            {successMessage}
          </p>
        )}
      </div>
    );
  }

  // ── Pending ───────────────────────────────────────────────────────────────

  return (
    <div className="rounded-[10px] border-[1.5px] border-charcoal bg-paper p-4 space-y-3">
      <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-charcoal-soft">
        Reply draft
      </p>

      {/* Body — edit mode vs. read mode */}
      {editMode ? (
        <div className="space-y-2">
          <Textarea
            value={editValue}
            onChange={(e) => setEditValue(e.target.value)}
            rows={8}
            aria-label="Edit draft body"
            className="font-mono text-[12px]"
          />
          <div className="flex gap-2">
            <Button
              variant="primary"
              size="touch"
              onClick={() =>
                void run('save', async () => {
                  await onEdit(editValue);
                })
              }
              disabled={busy || editValue.trim().length === 0}
              aria-label="Save draft"
            >
              {inflight === 'save' ? 'Saving…' : 'Save'}
            </Button>
            <Button
              variant="default"
              size="touch"
              onClick={() => {
                setEditMode(false);
                setEditValue('');
              }}
              disabled={busy}
              aria-label="Cancel edit"
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <pre className="font-mono text-[12px] leading-[1.6] text-charcoal whitespace-pre-wrap bg-cream rounded-[8px] p-3 border-[1.5px] border-line">
          {draft.bodyText}
        </pre>
      )}

      {/* Action buttons — only shown outside edit mode. The buttons use
          `size="touch"` (44px) so they meet the WCAG mobile target at
          <md. At md+ the larger size is still acceptable inside the
          two-pane layout — it's the bottom of the action chain, no other
          buttons crowd this corner. */}
      {!editMode && (
        <div className="flex flex-wrap gap-2 pt-1">
          <Button
            variant="default"
            size="touch"
            onClick={() => {
              setEditValue(draft.bodyText);
              setEditMode(true);
            }}
            disabled={busy}
            aria-label="Edit draft"
          >
            Edit
          </Button>
          <Button
            variant="primary"
            size="touch"
            onClick={() => void run('approve', onApprove)}
            disabled={busy}
            aria-label="Approve and send"
          >
            {inflight === 'approve' ? 'Sending…' : 'Approve & Send'}
          </Button>
          <Button
            variant="default"
            size="touch"
            onClick={() => void run('skip', onSkip)}
            disabled={busy}
            aria-label="Skip draft"
          >
            {inflight === 'skip' ? 'Skipping…' : 'Skip'}
          </Button>
          <Button
            variant="ghost"
            size="touch"
            onClick={() => void run('regenerate', onRegenerate)}
            disabled={busy}
            aria-label="Regenerate draft"
          >
            {inflight === 'regenerate' ? 'Regenerating…' : 'Regenerate'}
          </Button>
        </div>
      )}

      {errorMessage && (
        <p className="text-[12px] text-rust" role="alert">
          {errorMessage}
        </p>
      )}
      {successMessage && (
        <p className="text-[12px] text-teal-deep" role="status">
          {successMessage}
        </p>
      )}
    </div>
  );
}
