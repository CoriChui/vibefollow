import type { DemoInsights } from '@/lib/demo-client';

interface InsightPanelProps {
  insights: DemoInsights;
}

/**
 * Displays the AI-generated send insights for a demo email.
 *
 * Estimated metrics are always labelled as "estimated" so they are never
 * mistaken for measured results from the visitor's real product.
 */
export function InsightPanel({ insights }: InsightPanelProps) {
  const { sendDay, estimate } = insights;

  return (
    <aside
      aria-label="Email insights"
      className="rounded-card border-[1.5px] border-charcoal bg-cream p-5 space-y-5"
    >
      <div>
        <p className="text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft mb-1">
          Best send day
        </p>
        <p className="text-base font-semibold text-charcoal">{sendDay.copy}</p>
        <p className="mt-1 text-xs text-charcoal/50 leading-snug">Day {sendDay.day}</p>
      </div>

      <div className="border-t border-charcoal/15 pt-5">
        <p className="text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft mb-3">
          Estimated performance
        </p>
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-[10px] border-[1.5px] border-charcoal/30 bg-paper px-3 py-3 text-center">
            <p
              aria-label={`Estimated open rate: ${estimate.openRatePct} percent`}
              className="text-2xl font-bold text-charcoal tabular-nums"
            >
              {estimate.openRatePct}%
            </p>
            <p className="mt-0.5 text-[11px] text-charcoal-soft">Estimated open rate</p>
          </div>
          <div className="rounded-[10px] border-[1.5px] border-charcoal/30 bg-paper px-3 py-3 text-center">
            <p
              aria-label={`Estimated CTA click rate: ${estimate.ctaRatePct} percent`}
              className="text-2xl font-bold text-charcoal tabular-nums"
            >
              {estimate.ctaRatePct}%
            </p>
            <p className="mt-0.5 text-[11px] text-charcoal-soft">Estimated CTA rate</p>
          </div>
        </div>
        <p className="mt-3 text-xs text-charcoal-soft italic leading-snug">
          Estimated based on: {estimate.basis}
        </p>
      </div>
    </aside>
  );
}
