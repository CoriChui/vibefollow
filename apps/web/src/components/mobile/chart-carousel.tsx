/**
 * ChartCarousel — horizontal swipe carousel for chart / metric groups on
 * the <md mobile shell.
 *
 * Below `md`:
 *   Each child becomes a full-width snap point inside a horizontally
 *   scrollable container (`scroll-snap-type: x mandatory`). A row of
 *   pagination dots is rendered below the strip; tapping a dot scrolls
 *   the strip to that index. The active dot reflects scroll position via
 *   `IntersectionObserver` watching each child's viewport intersection.
 *
 * At `md:` and up:
 *   Children are laid out as a grid (`grid-cols-2 lg:grid-cols-3 gap-4`)
 *   — the M3 plan's "one chart per screen" rule only applies on mobile.
 *
 * The plan (§5.6) calls out Recharts `<ResponsiveContainer>` as the
 * sizing primitive for chart bodies. `<ChartCarousel>` does not assume
 * Recharts — it accepts any `ReactNode[]` and lets each child render
 * whatever it wants. If a chart library is later wired in, the chart
 * itself can use `<ResponsiveContainer>` inside the snap-point body
 * without changes here.
 *
 * Each dot is a 44×44 touch target (locked decision #6).
 */

import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { useIsBelow } from '@/lib/viewport';

export interface ChartCarouselProps {
  /** Each child becomes a snap-point page at <md and a grid cell at md+. */
  children: React.ReactNode[];
  /** Accessible label for the strip (e.g. "Performance charts"). */
  ariaLabel?: string;
  className?: string;
}

/**
 * Visual size of the pagination dot. The hit target is extended to 44px
 * via padding on the wrapping button to honour the touch-target floor.
 */
const DOT_SIZE_PX = 8;

export function ChartCarousel({ children, ariaLabel, className }: ChartCarouselProps) {
  const isMobile = useIsBelow('md');
  const scrollRef = useRef<HTMLDivElement | null>(null);
  // Each child gets an element ref so the IntersectionObserver can track
  // which snap point is most visible. Refs are stored in an array indexed
  // by child position; `setItemRef(i)` returns a ref-setter for that slot.
  const itemRefs = useRef<Array<HTMLElement | null>>([]);
  const [activeIndex, setActiveIndex] = useState(0);

  const slots = children;
  const count = slots.length;

  // Keep the ref array aligned with the current child count so stale refs
  // don't linger across re-renders that change the carousel size.
  if (itemRefs.current.length !== count) {
    itemRefs.current = itemRefs.current.slice(0, count);
    while (itemRefs.current.length < count) itemRefs.current.push(null);
  }

  useEffect(() => {
    if (!isMobile) return;
    const root = scrollRef.current;
    if (!root) return;
    if (typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        // Pick the entry with the highest intersection ratio in this batch
        // and reflect it as the active index. Lots of entries can fire in
        // one callback during a fast swipe; we just keep the strongest.
        let bestRatio = 0;
        let bestIndex: number | null = null;
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          if (e.intersectionRatio > bestRatio) {
            bestRatio = e.intersectionRatio;
            const idx = Number((e.target as HTMLElement).dataset.carouselIndex ?? '-1');
            if (Number.isFinite(idx) && idx >= 0) bestIndex = idx;
          }
        }
        if (bestIndex !== null) setActiveIndex(bestIndex);
      },
      {
        root,
        // 60% threshold — comfortably past the snap point so the active
        // dot flips at the right moment during a swipe.
        threshold: [0.6],
      },
    );

    for (const el of itemRefs.current) {
      if (el) observer.observe(el);
    }

    return () => observer.disconnect();
    // Re-attach when the count changes so newly mounted children get observed.
  }, [isMobile, count]);

  function setItemRef(index: number) {
    return (el: HTMLElement | null) => {
      itemRefs.current[index] = el;
    };
  }

  function scrollToIndex(index: number) {
    const target = itemRefs.current[index];
    const root = scrollRef.current;
    if (!target || !root) return;
    // scrollIntoView with inline:'start' inside the scroll container — both
    // chart cards and the container honour `scroll-snap-align: start` so
    // the strip lands cleanly at the snap point.
    target.scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' });
  }

  if (!isMobile) {
    return (
      <div
        className={cn('grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4', className)}
        aria-label={ariaLabel}
      >
        {slots.map((child, i) => (
          <div key={i}>{child}</div>
        ))}
      </div>
    );
  }

  return (
    <div className={cn('space-y-3', className)} aria-label={ariaLabel}>
      <div
        ref={scrollRef}
        role="group"
        aria-roledescription="carousel"
        className={cn(
          'flex overflow-x-auto scroll-smooth',
          '[scroll-snap-type:x_mandatory]',
          // Hide scrollbar visually but keep keyboard scroll working.
          '[scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden',
          // Negative side margin matches the page container's px-4 so the
          // snap points fill the viewport edge-to-edge at <md.
          '-mx-4',
        )}
      >
        {slots.map((child, i) => (
          <div
            key={i}
            ref={setItemRef(i)}
            data-carousel-index={i}
            aria-roledescription="slide"
            aria-label={`Slide ${i + 1} of ${count}`}
            className={cn(
              // One snap point per child, full width of the viewport. Padding
              // brings the inner content back inside the negative-mx gutter.
              'min-w-full shrink-0 [scroll-snap-align:start] px-4',
            )}
          >
            {child}
          </div>
        ))}
      </div>
      {count > 1 && (
        <div
          className="flex items-center justify-center gap-1"
          role="tablist"
          aria-label="Carousel pagination"
        >
          {slots.map((_, i) => {
            const isActive = i === activeIndex;
            return (
              <button
                key={i}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-label={`Go to slide ${i + 1} of ${count}`}
                onClick={() => scrollToIndex(i)}
                // 44px touch target. The visible dot is centered inside via
                // before:pseudo-element padding; the outer button is sized
                // to the touch-target floor.
                className={cn(
                  'inline-flex items-center justify-center w-11 h-11 rounded-full',
                  'focus:outline-none focus-visible:ring-2 focus-visible:ring-orange',
                )}
              >
                <span
                  className={cn(
                    'block rounded-full transition-colors',
                    isActive ? 'bg-charcoal' : 'bg-charcoal/25',
                  )}
                  style={{ width: DOT_SIZE_PX, height: DOT_SIZE_PX }}
                />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
