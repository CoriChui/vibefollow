import * as React from 'react';
import { cn } from '@/lib/utils';

export interface AtomMarkProps extends React.SVGAttributes<SVGSVGElement> {
  size?: number;
  animated?: boolean;
}

/**
 * Atomic-age mark — three orbits + nucleus.
 *
 * Animation strategy (SMIL `<animateTransform>`):
 * - Each orbit is a `<g>` containing the ring (ellipse) AND the dot at
 *   its right edge. The whole group rotates as a unit — so ring + dot
 *   stay welded together visually.
 * - All three orbits share the SAME 3s period and SAME direction. Lock-
 *   step rotation keeps the rings from ever crossing into a flat-looking
 *   alignment (the "distortion at the end" the asynchronous-period
 *   version showed).
 * - Static SVG `transform="rotate(N 20 20)"` on the inner content sets
 *   each orbit's angular offset (0° / 60° / 120°). Since the group's
 *   `<animateTransform>` adds an EXTRA rotation on top, the static
 *   offset stays constant — orbit 2 is always 60° behind orbit 1 etc.
 */
const AtomMark = React.forwardRef<SVGSVGElement, AtomMarkProps>(
  ({ size = 36, animated = false, className, ...props }, ref) => {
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
          <ellipse cx="20" cy="20" rx="18" ry="6" stroke="#1F1A14" strokeWidth="1.5" />
          <circle cx="38" cy="20" r="1.6" fill="#1F1A14" />
          {animated && (
            <animateTransform
              attributeName="transform"
              attributeType="XML"
              type="rotate"
              from="0 20 20"
              to="360 20 20"
              dur="3s"
              repeatCount="indefinite"
            />
          )}
        </g>

        {/* Orbit 2 — 60° offset, teal */}
        <g>
          <g transform="rotate(60 20 20)">
            <ellipse cx="20" cy="20" rx="18" ry="6" stroke="#4A7C7E" strokeWidth="1.5" />
            <circle cx="38" cy="20" r="1.4" fill="#4A7C7E" />
          </g>
          {animated && (
            <animateTransform
              attributeName="transform"
              attributeType="XML"
              type="rotate"
              from="0 20 20"
              to="360 20 20"
              dur="3s"
              repeatCount="indefinite"
            />
          )}
        </g>

        {/* Orbit 3 — 120° offset, orange */}
        <g>
          <g transform="rotate(120 20 20)">
            <ellipse cx="20" cy="20" rx="18" ry="6" stroke="#E8743C" strokeWidth="1.5" />
            <circle cx="38" cy="20" r="1.4" fill="#E8743C" />
          </g>
          {animated && (
            <animateTransform
              attributeName="transform"
              attributeType="XML"
              type="rotate"
              from="0 20 20"
              to="360 20 20"
              dur="3s"
              repeatCount="indefinite"
            />
          )}
        </g>

        {/* Nucleus — static, the still center */}
        <circle cx="20" cy="20" r="4" fill="#E8743C" />
      </svg>
    );
  },
);
AtomMark.displayName = 'AtomMark';

export { AtomMark };
