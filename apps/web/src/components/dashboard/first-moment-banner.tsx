/**
 * FirstMomentBanner — celebration banner shown the first time the
 * founder hits a milestone (first draft, first send, first reply,
 * first positive reply). Mounts at the top of the dashboard, above
 * the greeting. Auto-dismisses after 12s; manually dismissible.
 *
 * Visual: cream paper card with a thick teal-deep left rail, a
 * "FIRST!" eyebrow + serif headline + one-line body + CTA link +
 * close button. Tiny CSS-only confetti at the top-right corner for
 * a moment of delight without pulling in a library.
 *
 * Once-per-account: the parent (dashboard) calls
 * `useFirstMomentCelebration` which tracks dismissal in localStorage
 * and only returns an `active` celebration the first time. The
 * banner returns null when active is null, so unmount is clean.
 */

import { useEffect } from 'react';
import { Link } from 'react-router';
import { X } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Eyebrow } from '@/components/ui/eyebrow';
import type { Celebration } from '@/hooks/useFirstMomentCelebration';

const AUTO_DISMISS_MS = 12_000;

interface Props {
  celebration: Celebration | null;
  onDismiss: () => void;
}

export function FirstMomentBanner({ celebration, onDismiss }: Props) {
  // Auto-dismiss after AUTO_DISMISS_MS so the banner doesn't linger
  // across the rest of the founder's session. The timer is keyed on
  // `celebration.kind` so each new milestone gets its own fresh
  // 12-second window.
  useEffect(() => {
    if (!celebration) return;
    const id = setTimeout(onDismiss, AUTO_DISMISS_MS);
    return () => clearTimeout(id);
  }, [celebration?.kind, onDismiss, celebration]);

  if (!celebration) return null;

  return (
    <Card
      variant="paper"
      role="status"
      aria-live="polite"
      className="relative overflow-hidden border-l-[4px] border-l-teal-deep p-5 md:p-6 animate-in fade-in slide-in-from-top-1 duration-300"
    >
      {/* Tiny CSS confetti scatter in the top-right corner. Six dots,
          random offsets/colors/animations defined inline so a future
          founder can't accidentally delete them by tree-shaking. */}
      <span aria-hidden="true" className="pointer-events-none absolute -top-2 right-6 flex gap-1">
        <span className="block w-1.5 h-1.5 rounded-full bg-rust animate-bounce [animation-delay:0ms]" />
        <span className="block w-1.5 h-1.5 rounded-full bg-mustard animate-bounce [animation-delay:80ms]" />
        <span className="block w-1.5 h-1.5 rounded-full bg-teal animate-bounce [animation-delay:160ms]" />
        <span className="block w-1.5 h-1.5 rounded-full bg-orange animate-bounce [animation-delay:240ms]" />
        <span className="block w-1.5 h-1.5 rounded-full bg-rust animate-bounce [animation-delay:320ms]" />
      </span>

      <div className="flex items-start justify-between gap-4">
        <div className="flex-1 min-w-0">
          <Eyebrow tone="teal" prefix="rule" className="mb-2">
            {celebration.eyebrow}
          </Eyebrow>
          <h3 className="font-serif font-bold text-[22px] md:text-[26px] leading-tight tracking-[-0.02em] text-charcoal">
            {celebration.title}
          </h3>
          <p className="mt-2 text-[13px] md:text-[14px] text-charcoal-soft max-w-[600px]">
            {celebration.body}
          </p>
          {celebration.cta && (
            <Link
              to={celebration.cta.href}
              onClick={onDismiss}
              className="mt-3 inline-flex items-center gap-1 font-mono text-[11px] uppercase tracking-[0.18em] text-teal-deep hover:text-teal-deep/80 no-underline"
            >
              {celebration.cta.label} →
            </Link>
          )}
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className="flex-none w-8 h-8 grid place-items-center rounded-full text-charcoal-soft hover:bg-cream-warm hover:text-charcoal transition-colors"
        >
          <X className="w-4 h-4" strokeWidth={1.75} />
        </button>
      </div>
    </Card>
  );
}
