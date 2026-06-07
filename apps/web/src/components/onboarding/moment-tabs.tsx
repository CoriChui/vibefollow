import { cn } from '@/lib/utils';
import type { StarterEmail, StarterMoment } from '@/lib/starter-emails-client';
import { MOMENT_META, MOMENT_ORDER } from './moment-meta';

interface MomentTabsProps {
  byMoment: Map<StarterMoment, StarterEmail>;
  active: StarterMoment;
  onSelect: (moment: StarterMoment) => void;
}

/** Pill tabs, one per starter-email moment. Ready rows get a check; anything
 *  else (pending, failed, missing row) shows a pulsing "writing" dot — the
 *  backend guarantees failed rows are re-filled with fallback content, so the
 *  UI never surfaces a dead-end failure state. */
export function MomentTabs({ byMoment, active, onSelect }: MomentTabsProps) {
  return (
    <div className="flex flex-wrap justify-center gap-2">
      {MOMENT_ORDER.map((moment) => {
        const isReady = byMoment.get(moment)?.status === 'ready';
        const isActive = moment === active;
        return (
          <button
            key={moment}
            type="button"
            aria-pressed={isActive}
            onClick={() => onSelect(moment)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-pill border-[1.5px] px-3 py-1.5',
              'text-xs font-medium transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange',
              isActive
                ? 'border-charcoal bg-charcoal text-cream'
                : 'border-line bg-paper text-charcoal-soft hover:border-line-strong hover:text-charcoal',
            )}
          >
            {isReady ? (
              <span aria-hidden="true">✓</span>
            ) : (
              <span
                className="inline-block w-1.5 h-1.5 rounded-full bg-current animate-pulse"
                aria-hidden="true"
              />
            )}
            {MOMENT_META[moment].eyebrow}
            {!isReady && <span className="sr-only">, writing</span>}
          </button>
        );
      })}
    </div>
  );
}
