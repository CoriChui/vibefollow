/**
 * AnalyticsOverlay — full-screen slide-up sheet that hosts the
 * AnalyticsBody. Replaces the prior /projects/analytics route as the
 * canonical surface for detailed metrics; the chip on the dashboard
 * is the only entry-point in the navigation.
 *
 * Mobile (`<md`): bottom sheet, capped to 92dvh, slides up.
 * Desktop (`md+`): centered overlay, 95vw × 92dvh max, anchored
 *   below a sticky header so the close + title don't scroll.
 *
 * Closing surfaces:
 *   - `×` close button in the header
 *   - Backdrop click (Dialog default)
 *   - Escape (Dialog default)
 */

import { X } from 'lucide-react';
import { AnalyticsBody } from '@/routes/projects/analytics';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function AnalyticsOverlay({ open, onOpenChange }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        mobileVariant="fullscreen"
        // Desktop overlay sizes to its content: max-w 820px (narrow
        // enough to keep the three-column card layout from sprawling),
        // max-h 92dvh (cap so it never overflows the viewport), but
        // no forced height — the modal collapses to fit whatever
        // AnalyticsBody actually renders.
        className="md:max-w-[820px] md:w-[95vw] md:max-h-[92dvh] md:rounded-card md:left-[50%] md:top-[50%] md:translate-x-[-50%] md:translate-y-[-50%] md:border-[1.5px] md:border-charcoal md:shadow-[0_24px_64px_-24px_rgba(20,20,20,0.4)] md:flex md:flex-col md:p-0 md:gap-0 bg-cream"
        aria-describedby={undefined}
        data-testid="analytics-overlay"
      >
        {/* Sticky header — close + title. Stays anchored while the
            body scrolls underneath. */}
        <div className="flex-none flex items-center justify-between gap-4 px-5 md:px-8 py-4 border-b-[1.5px] border-line bg-cream/95 backdrop-blur-sm">
          <div>
            <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-teal-deep">
              Reports
            </div>
            <DialogTitle className="font-serif font-black text-[22px] md:text-[28px] leading-none tracking-[-0.02em] text-charcoal mt-1">
              Detailed analytics
            </DialogTitle>
          </div>
          <DialogClose
            aria-label="Close analytics"
            className="flex-none w-9 h-9 rounded-full border-[1.5px] border-charcoal/30 hover:border-charcoal hover:bg-cream-warm/60 grid place-items-center transition-colors"
          >
            <X className="w-[18px] h-[18px]" strokeWidth={1.75} />
          </DialogClose>
        </div>

        {/* Scrolling body — renders the same AnalyticsBody used by
            the legacy route, with `inline` so its outer page padding
            is dropped (the overlay owns its own padding). */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 md:px-8 py-6 md:py-8">
          <AnalyticsBody inline />
        </div>
      </DialogContent>
    </Dialog>
  );
}
