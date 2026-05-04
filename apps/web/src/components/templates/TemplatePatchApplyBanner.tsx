/**
 * TemplatePatchApplyBanner — yellow confirmation banner for applying a proposed
 * template patch.
 *
 * Shows: headline with phrase + template name, 60-second countdown derived from
 * expiresAt via Luxon (never new Date(string)), Apply / Discard buttons.
 */

import { useEffect, useState } from 'react';
import { DateTime } from 'luxon';

type Props = {
  confirmationToken: string;
  phrase: string;
  templateName?: string;
  /** ISO timestamp — when the confirmation token expires. */
  expiresAt: string;
  onApply: (token: string) => Promise<void> | void;
  onCancel: () => void;
};

/** Compute seconds remaining until expiresAt (floor, min 0). */
function secondsUntil(expiresAt: string): number {
  const exp = DateTime.fromISO(expiresAt, { zone: 'utc' });
  const diff = exp.diffNow('seconds').seconds;
  return Math.max(0, Math.floor(diff));
}

export function TemplatePatchApplyBanner({
  confirmationToken,
  phrase,
  templateName,
  expiresAt,
  onApply,
  onCancel,
}: Props) {
  const [secondsLeft, setSecondsLeft] = useState(() => secondsUntil(expiresAt));
  const [isPending, setIsPending] = useState(false);

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const id = setInterval(() => {
      setSecondsLeft(secondsUntil(expiresAt));
    }, 1000);
    return () => clearInterval(id);
  }, [expiresAt, secondsLeft]);

  const target = templateName ?? 'template';
  const isExpired = secondsLeft <= 0;

  async function handleApply() {
    setIsPending(true);
    try {
      await onApply(confirmationToken);
    } finally {
      setIsPending(false);
    }
  }

  return (
    <div
      className="px-5 py-3 bg-mustard/20 border-t border-mustard/40"
      role="alert"
      aria-label="Apply patch confirmation"
      data-testid="patch-apply-banner"
    >
      <p className="text-[13px] text-charcoal font-medium mb-1">
        Apply &lsquo;<span data-testid="banner-phrase">{phrase}</span>&rsquo; to{' '}
        <span className="font-mono text-[12px]">{target}</span>?
      </p>

      {!isExpired && (
        <p className="text-[11px] text-charcoal-soft font-mono mb-3" data-testid="banner-countdown">
          Expires in {secondsLeft}s
        </p>
      )}
      {isExpired && (
        <p className="text-[11px] text-rust font-mono mb-3" data-testid="banner-expired">
          Token expired — propose a new patch to try again.
        </p>
      )}

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => {
            void handleApply();
          }}
          disabled={isPending || isExpired}
          className="px-3 py-1.5 bg-charcoal text-cream text-[12px] font-mono rounded-[6px] hover:opacity-80 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed"
          aria-label="Apply patch"
          data-testid="patch-apply-btn"
        >
          {isPending ? 'Applying…' : 'Apply'}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="px-3 py-1.5 bg-cream border border-line text-charcoal-soft text-[12px] font-mono rounded-[6px] hover:opacity-80 transition-opacity"
          aria-label="Discard patch"
          data-testid="patch-discard-btn"
        >
          Discard
        </button>
      </div>
    </div>
  );
}
