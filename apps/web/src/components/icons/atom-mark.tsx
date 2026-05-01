import * as React from 'react';
import { cn } from '@/lib/utils';

export interface AtomMarkProps extends React.SVGAttributes<SVGSVGElement> {
  size?: number;
  animated?: boolean;
}

/**
 * Atomic-age mark — three orbits + nucleus.
 *
 * Animation uses SVG `<animateMotion>` with `<mpath>` references so each
 * dot travels ALONG its orbit path. The orbit rings themselves stay
 * stationary — that's the difference from the previous CSS / SMIL
 * `rotate` approaches, which rotated the whole orbit (ring + dot) and
 * made the elliptical rings appear to twist through 3D as they swept
 * through 0–360°. At slow speeds that read as a 3D shimmer; at the
 * 4s / 3s / 5s rotation speeds it just looked distorted.
 *
 * Each orbit is a `<g>` wrapping the static orbit path + a dot. The
 * `<g>` carries the static angular offset (0° / 60° / 120°). The dot
 * has an `<animateMotion>` child that follows the orbit path id via
 * `<mpath>`. Orbit 2 reverses direction via `keyPoints="1;0"`.
 *
 * Each orbit's `<path>` id is suffixed with a unique React-instance id
 * so multiple AtomMarks on the same page (e.g. a small static one in
 * the sidebar + a big animated one in a loading state) don't collide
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
          <circle r="1.6" fill="#1F1A14">
            {animated && (
              <animateMotion dur="4s" repeatCount="indefinite">
                <mpath href={`#${o1}`} />
              </animateMotion>
            )}
            {!animated && <set attributeName="cx" to="38" />}
            {!animated && <set attributeName="cy" to="20" />}
          </circle>
        </g>

        {/* Orbit 2 — 60° offset, teal, reverse direction */}
        <g transform="rotate(60 20 20)">
          <path id={o2} d={ellipsePath} stroke="#4A7C7E" strokeWidth="1.5" fill="none" />
          <circle r="1.4" fill="#4A7C7E">
            {animated && (
              <animateMotion
                dur="3s"
                repeatCount="indefinite"
                keyPoints="1;0"
                keyTimes="0;1"
                calcMode="linear"
              >
                <mpath href={`#${o2}`} />
              </animateMotion>
            )}
            {!animated && <set attributeName="cx" to="38" />}
            {!animated && <set attributeName="cy" to="20" />}
          </circle>
        </g>

        {/* Orbit 3 — 120° offset, orange */}
        <g transform="rotate(120 20 20)">
          <path id={o3} d={ellipsePath} stroke="#E8743C" strokeWidth="1.5" fill="none" />
          <circle r="1.4" fill="#E8743C">
            {animated && (
              <animateMotion dur="5s" repeatCount="indefinite">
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
