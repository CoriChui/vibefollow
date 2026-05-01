import * as React from 'react';
import { cn } from '@/lib/utils';

export interface StarburstProps extends React.SVGAttributes<SVGSVGElement> {
  size?: number;
  color?: string;
  centerColor?: string;
}

const Starburst = React.forwardRef<SVGSVGElement, StarburstProps>(
  ({ size = 36, color = 'currentColor', centerColor = '#E8743C', className, ...props }, ref) => {
    return (
      <svg
        ref={ref}
        width={size}
        height={size}
        viewBox="0 0 36 36"
        fill="none"
        aria-hidden="true"
        className={cn(className)}
        {...props}
      >
        <g stroke={color} strokeWidth="1.5" strokeLinecap="round">
          <line x1="18" y1="2" x2="18" y2="34" />
          <line x1="2" y1="18" x2="34" y2="18" />
          <line x1="6" y1="6" x2="30" y2="30" />
          <line x1="30" y1="6" x2="6" y2="30" />
        </g>
        <circle cx="18" cy="18" r="4" fill={centerColor} />
      </svg>
    );
  },
);
Starburst.displayName = 'Starburst';

export { Starburst };
