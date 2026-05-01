import * as React from 'react';
import { cn } from '@/lib/utils';

export interface BirdMarkProps extends React.SVGAttributes<SVGSVGElement> {
  size?: number;
  pose?: 'fly' | 'perch';
}

const BirdMark = React.forwardRef<SVGSVGElement, BirdMarkProps>(
  ({ size = 64, pose = 'fly', className, ...props }, ref) => {
    return (
      <svg
        ref={ref}
        width={size}
        height={size}
        viewBox="0 0 80 60"
        fill="none"
        aria-hidden="true"
        className={cn(pose === 'fly' ? 'motion-safe:animate-drift' : undefined, className)}
        {...props}
      >
        {/* Body */}
        <ellipse cx="40" cy="28" rx="22" ry="9" fill="#1F1A14" />
        {/* Head */}
        <circle cx="60" cy="20" r="6" fill="#1F1A14" />
        {/* Eye */}
        <circle cx="62" cy="19" r="1.5" fill="#F5EBD8" />
        {/* Beak */}
        <path d="M 66 18 L 74 17 L 66 22 Z" fill="#D4A53A" />
        {/* Wing accent */}
        <path d="M 22 28 Q 28 18 42 20 Q 36 28 22 28 Z" fill="#E8743C" />
        {/* Legs (only when perched) */}
        {pose === 'perch' && (
          <>
            <line x1="40" y1="36" x2="42" y2="48" stroke="#1F1A14" strokeWidth="1.5" />
            <line x1="32" y1="36" x2="34" y2="48" stroke="#1F1A14" strokeWidth="1.5" />
          </>
        )}
      </svg>
    );
  },
);
BirdMark.displayName = 'BirdMark';

export { BirdMark };
