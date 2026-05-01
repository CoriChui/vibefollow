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
 * - Rings stay STATIC at their fixed angular offsets (0° / 60° / 120°).
 *   Rotating an ellipse around its center visibly stretches and squashes
 *   it because the ellipse looks different at every angle.
 * - Only the DOTS rotate. Each dot traces a circle of radius 18 around
 *   the nucleus. The dot doesn't perfectly track the ellipse perimeter
 *   (rx=18 ry=6 is a stretched circle, the dot path is a true circle),
 *   but visually reads as a particle orbiting the nucleus.
 * - All three orbits share the same 3s period — synchronization is
 *   intentional, the static angular offsets keep the dots visually
 *   separated at all times.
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
        <ellipse cx="20" cy="20" rx="18" ry="6" stroke="#1F1A14" strokeWidth="1.5" />
        <circle cx="38" cy="20" r="1.6" fill="#1F1A14">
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
        </circle>

        {/* Orbit 2 — 60° offset, teal */}
        <ellipse
          cx="20"
          cy="20"
          rx="18"
          ry="6"
          stroke="#4A7C7E"
          strokeWidth="1.5"
          transform="rotate(60 20 20)"
        />
        <circle cx="38" cy="20" r="1.4" fill="#4A7C7E" transform="rotate(60 20 20)">
          {animated && (
            <animateTransform
              attributeName="transform"
              attributeType="XML"
              type="rotate"
              from="60 20 20"
              to="420 20 20"
              dur="3s"
              repeatCount="indefinite"
            />
          )}
        </circle>

        {/* Orbit 3 — 120° offset, orange */}
        <ellipse
          cx="20"
          cy="20"
          rx="18"
          ry="6"
          stroke="#E8743C"
          strokeWidth="1.5"
          transform="rotate(120 20 20)"
        />
        <circle cx="38" cy="20" r="1.4" fill="#E8743C" transform="rotate(120 20 20)">
          {animated && (
            <animateTransform
              attributeName="transform"
              attributeType="XML"
              type="rotate"
              from="120 20 20"
              to="480 20 20"
              dur="3s"
              repeatCount="indefinite"
            />
          )}
        </circle>

        {/* Nucleus — static, the still center */}
        <circle cx="20" cy="20" r="4" fill="#E8743C" />
      </svg>
    );
  },
);
AtomMark.displayName = 'AtomMark';

export { AtomMark };
