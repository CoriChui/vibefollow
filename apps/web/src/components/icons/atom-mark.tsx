import * as React from 'react';
import { cn } from '@/lib/utils';

export interface AtomMarkProps extends React.SVGAttributes<SVGSVGElement> {
  size?: number;
  animated?: boolean;
}

/**
 * Atomic-age mark — three orbits + nucleus.
 *
 * Animation strategy:
 * - Rings are STATIC at 0° / 60° / 120°. Rotating an asymmetric ellipse
 *   visibly stretches and squashes (an ellipse looks different at every
 *   angle), which made the previous rotating-ring versions read as
 *   "pulsating" rather than orbiting. Static rings are the textbook
 *   atom-diagram pattern and what modern loading spinners use.
 * - Three DOTS orbit the nucleus on circular paths. Different periods
 *   (4 / 3 / 5 seconds) and one reversed direction keep the dots from
 *   syncing into a static-looking arrangement.
 *
 * Each dot's path is a true circle of radius 18 around the nucleus —
 * slightly off the corresponding ellipse perimeter at non-cardinal
 * points, but the eye reads it as a particle orbiting the atom.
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
        {/* Static rings */}
        <ellipse cx="20" cy="20" rx="18" ry="6" stroke="#1F1A14" strokeWidth="1.5" />
        <ellipse
          cx="20"
          cy="20"
          rx="18"
          ry="6"
          stroke="#4A7C7E"
          strokeWidth="1.5"
          transform="rotate(60 20 20)"
        />
        <ellipse
          cx="20"
          cy="20"
          rx="18"
          ry="6"
          stroke="#E8743C"
          strokeWidth="1.5"
          transform="rotate(120 20 20)"
        />

        {/* Orbit-1 dot — charcoal, 4s clockwise */}
        <circle cx="38" cy="20" r="1.8" fill="#1F1A14">
          {animated && (
            <animateTransform
              attributeName="transform"
              attributeType="XML"
              type="rotate"
              from="0 20 20"
              to="360 20 20"
              dur="4s"
              repeatCount="indefinite"
            />
          )}
        </circle>

        {/* Orbit-2 dot — teal, 3s counter-clockwise (start at 60°) */}
        <circle cx="38" cy="20" r="1.6" fill="#4A7C7E" transform="rotate(60 20 20)">
          {animated && (
            <animateTransform
              attributeName="transform"
              attributeType="XML"
              type="rotate"
              from="60 20 20"
              to="-300 20 20"
              dur="3s"
              repeatCount="indefinite"
            />
          )}
        </circle>

        {/* Orbit-3 dot — orange, 5s clockwise (start at 120°) */}
        <circle cx="38" cy="20" r="1.6" fill="#E8743C" transform="rotate(120 20 20)">
          {animated && (
            <animateTransform
              attributeName="transform"
              attributeType="XML"
              type="rotate"
              from="120 20 20"
              to="480 20 20"
              dur="5s"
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
