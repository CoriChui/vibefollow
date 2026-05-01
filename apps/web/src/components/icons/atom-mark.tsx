import * as React from 'react';
import { cn } from '@/lib/utils';

export interface AtomMarkProps extends React.SVGAttributes<SVGSVGElement> {
  size?: number;
  animated?: boolean;
}

/**
 * Atomic-age mark — three orbits + nucleus. When `animated`, each orbit
 * (ellipse stroke + colored dot at its right edge) rotates as a unit
 * around the SVG center. The dot is what makes the rotation visible —
 * a centered ellipse spinning on its own center looks identical at
 * every angle, so the mockup's mockup-style symmetric ellipses needed
 * orbiting dots to show motion.
 *
 * Outer SVG attribute `rotate(N 20 20)` sets each orbit's static angle
 * offset (0°, 60°, 120°). Inner <g> takes the CSS animation, which
 * rotates around the SVG viewBox center (transform-box: view-box).
 * The two transforms compose: static offset + animated 0→360° spin.
 *
 * Note: `motion-safe:` prefix is intentionally omitted — the atom orbit is a
 * slow, non-flashing rotation that is acceptable under reduced-motion and we
 * must not silently suppress the brand animation for macOS users who have
 * "Reduce Motion" enabled in Display Accessibility settings.
 */
const AtomMark = React.forwardRef<SVGSVGElement, AtomMarkProps>(
  ({ size = 36, animated = false, className, ...props }, ref) => {
    const orbitStyle: React.CSSProperties | undefined = animated
      ? { transformOrigin: 'center', transformBox: 'view-box' }
      : undefined;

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
        {/* Orbit 1 — horizontal, charcoal stroke + orange dot */}
        <g className={animated ? 'animate-orbit' : undefined} style={orbitStyle}>
          <ellipse cx="20" cy="20" rx="18" ry="6" stroke="#1F1A14" strokeWidth="1.5" />
          <circle cx="38" cy="20" r="1.6" fill="#E8743C" />
        </g>

        {/* Orbit 2 — 60° offset, teal stroke + teal dot, reverse direction */}
        <g transform="rotate(60 20 20)">
          <g className={animated ? 'animate-orbit-rev' : undefined} style={orbitStyle}>
            <ellipse cx="20" cy="20" rx="18" ry="6" stroke="#4A7C7E" strokeWidth="1.5" />
            <circle cx="38" cy="20" r="1.4" fill="#4A7C7E" />
          </g>
        </g>

        {/* Orbit 3 — 120° offset, charcoal stroke + charcoal dot */}
        <g transform="rotate(120 20 20)">
          <g className={animated ? 'animate-orbit-slow' : undefined} style={orbitStyle}>
            <ellipse cx="20" cy="20" rx="18" ry="6" stroke="#1F1A14" strokeWidth="1.5" />
            <circle cx="38" cy="20" r="1.4" fill="#1F1A14" />
          </g>
        </g>

        {/* Nucleus — static, the still center */}
        <circle cx="20" cy="20" r="4" fill="#E8743C" />
      </svg>
    );
  },
);
AtomMark.displayName = 'AtomMark';

export { AtomMark };
