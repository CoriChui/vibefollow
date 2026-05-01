import * as React from 'react';
import { cn } from '@/lib/utils';

export interface AtomMarkProps extends React.SVGAttributes<SVGSVGElement> {
  size?: number;
  animated?: boolean;
}

/**
 * Atomic-age mark — three orbits + nucleus.
 *
 * Animation uses SMIL `<animateTransform>` rather than CSS keyframes.
 * SMIL is SVG-native, composes cleanly with the parent group's static
 * SVG `transform` attribute, and bypasses every browser quirk we hit
 * with CSS `transform-box: view-box` on `<g>` elements (animation
 * silently failing to render even though the keyframes were correct).
 *
 * Each orbit is a `<g>` containing an ellipse stroke + a small dot
 * at the right edge. The whole `<g>` rotates 360° around (20,20),
 * with each orbit at a different period (4 / 3 / 5 seconds) and
 * orbit 2 reversing direction. The 4:3:5 stagger keeps the rings
 * from synchronizing into a static-looking composition.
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
        {/* Orbit 1 — horizontal, charcoal stroke + charcoal dot */}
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
              dur="4s"
              repeatCount="indefinite"
            />
          )}
        </g>

        {/* Orbit 2 — 60° offset, teal stroke + teal dot, reverse direction (3s) */}
        <g>
          <ellipse
            cx="20"
            cy="20"
            rx="18"
            ry="6"
            stroke="#4A7C7E"
            strokeWidth="1.5"
            transform="rotate(60 20 20)"
          />
          <circle cx="38" cy="20" r="1.4" fill="#4A7C7E" transform="rotate(60 20 20)" />
          {animated && (
            <animateTransform
              attributeName="transform"
              attributeType="XML"
              type="rotate"
              from="0 20 20"
              to="-360 20 20"
              dur="3s"
              repeatCount="indefinite"
            />
          )}
        </g>

        {/* Orbit 3 — 120° offset, orange stroke + orange dot (5s) */}
        <g>
          <ellipse
            cx="20"
            cy="20"
            rx="18"
            ry="6"
            stroke="#E8743C"
            strokeWidth="1.5"
            transform="rotate(120 20 20)"
          />
          <circle cx="38" cy="20" r="1.4" fill="#E8743C" transform="rotate(120 20 20)" />
          {animated && (
            <animateTransform
              attributeName="transform"
              attributeType="XML"
              type="rotate"
              from="0 20 20"
              to="360 20 20"
              dur="5s"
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
