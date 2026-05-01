import * as React from 'react';
import { cn } from '@/lib/utils';

export interface AtomMarkProps extends React.SVGAttributes<SVGSVGElement> {
  size?: number;
  animated?: boolean;
}

/**
 * Atomic-age mark — three orbits + nucleus.
 *
 * Animation uses SVG `<animateMotion>` with `<mpath>`: each dot travels
 * along its orbit path while the rings stay stationary. All three dots
 * share the same period (4s) and the same direction — they orbit in
 * lock-step, each on a 60°-offset ring. The result is a synchronised
 * three-electron atom rather than three independently spinning rings.
 *
 * Earlier iterations tried staggered speeds + reverse direction; that
 * produced visual chaos at fast tempos and a "wobble" at slow ones.
 * Same-speed-same-direction reads as one coherent motion.
 *
 * Each orbit's `<path>` id is suffixed with React.useId so multiple
 * AtomMarks on the same page (sidebar + loading state) don't collide
 * on `document.getElementById`.
 */
const AtomMark = React.forwardRef<SVGSVGElement, AtomMarkProps>(
  ({ size = 36, animated = false, className, ...props }, ref) => {
    const id = React.useId();
    const o1 = `${id}-o1`;
    const o2 = `${id}-o2`;
    const o3 = `${id}-o3`;

    // Ellipse perimeter as a path: rx=18, ry=6, centered (20,20).
    // Two arcs (sweep flag 1) form a closed ellipse: M (right) → arc → (left) → arc → (right).
    const ellipsePath = 'M 38 20 A 18 6 0 1 1 2 20 A 18 6 0 1 1 38 20 Z';

    return (
      <svg
        ref={ref}
        width={size}
        height={size}
        viewBox="0 0 40 40"
        fill="none"
        aria-hidden="true"
        className={cn(className)}
        {...props}
      >
        {/* Orbit 1 — horizontal, charcoal */}
        <g>
          <path id={o1} d={ellipsePath} stroke="#1F1A14" strokeWidth="1.5" fill="none" />
          <circle r="2.4" fill="#1F1A14">
            {animated && (
              <animateMotion dur="4s" repeatCount="indefinite">
                <mpath href={`#${o1}`} />
              </animateMotion>
            )}
            {!animated && <set attributeName="cx" to="38" />}
            {!animated && <set attributeName="cy" to="20" />}
          </circle>
        </g>

        {/* Orbit 2 — 60° offset, teal; phase-offset 1/3 ahead */}
        <g transform="rotate(60 20 20)">
          <path id={o2} d={ellipsePath} stroke="#4A7C7E" strokeWidth="1.5" fill="none" />
          <circle r="2.4" fill="#4A7C7E">
            {animated && (
              <animateMotion dur="4s" begin="-1.333s" repeatCount="indefinite">
                <mpath href={`#${o2}`} />
              </animateMotion>
            )}
            {!animated && <set attributeName="cx" to="38" />}
            {!animated && <set attributeName="cy" to="20" />}
          </circle>
        </g>

        {/* Orbit 3 — 120° offset, orange; phase-offset 2/3 ahead */}
        <g transform="rotate(120 20 20)">
          <path id={o3} d={ellipsePath} stroke="#E8743C" strokeWidth="1.5" fill="none" />
          <circle r="2.4" fill="#E8743C">
            {animated && (
              <animateMotion dur="4s" begin="-2.666s" repeatCount="indefinite">
                <mpath href={`#${o3}`} />
              </animateMotion>
            )}
            {!animated && <set attributeName="cx" to="38" />}
            {!animated && <set attributeName="cy" to="20" />}
          </circle>
        </g>

        {/* Nucleus — static, the still center */}
        <circle cx="20" cy="20" r="4" fill="#E8743C" />
      </svg>
    );
  },
);
AtomMark.displayName = 'AtomMark';

export { AtomMark };
