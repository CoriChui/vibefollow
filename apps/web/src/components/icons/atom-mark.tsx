import * as React from 'react';
import { cn } from '@/lib/utils';

export interface AtomMarkProps extends React.SVGAttributes<SVGSVGElement> {
  size?: number;
  animated?: boolean;
}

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
        {/* Nucleus */}
        <circle
          cx="20"
          cy="20"
          r="4"
          fill="#E8743C"
          className={animated ? 'motion-safe:animate-pulse' : undefined}
          style={animated ? { transformOrigin: 'center', transformBox: 'fill-box' } : undefined}
        />

        {/* Orbit 1 — horizontal */}
        <ellipse
          cx="20"
          cy="20"
          rx="18"
          ry="6"
          stroke="#1F1A14"
          strokeWidth="1.5"
          className={animated ? 'motion-safe:animate-orbit' : undefined}
          style={animated ? { transformOrigin: 'center', transformBox: 'fill-box' } : undefined}
        />

        {/* Orbit 2 — 60° rotated, teal */}
        <g transform="rotate(60 20 20)">
          <ellipse
            cx="20"
            cy="20"
            rx="18"
            ry="6"
            stroke="#4A7C7E"
            strokeWidth="1.5"
            className={animated ? 'motion-safe:animate-orbit-rev' : undefined}
            style={animated ? { transformOrigin: 'center', transformBox: 'fill-box' } : undefined}
          />
        </g>

        {/* Orbit 3 — 120° rotated */}
        <g transform="rotate(120 20 20)">
          <ellipse
            cx="20"
            cy="20"
            rx="18"
            ry="6"
            stroke="#1F1A14"
            strokeWidth="1.5"
            className={animated ? 'motion-safe:animate-orbit' : undefined}
            style={animated ? { transformOrigin: 'center', transformBox: 'fill-box' } : undefined}
          />
        </g>
      </svg>
    );
  },
);
AtomMark.displayName = 'AtomMark';

export { AtomMark };
