import * as React from 'react';
import { cn } from '@/lib/utils';
import { Starburst } from './starburst';

export interface StarburstLoaderProps {
  size?: number;
  color?: string;
  centerColor?: string;
  className?: string;
  'aria-label'?: string;
}

/**
 * Mid-century atomic-age loading affordance — the Starburst icon
 * pulses (scale + opacity + slight rotation) on a 1.6s cycle.
 *
 * Implementation note: the Tailwind keyframe (`starburst-pulse`) lives
 * on a wrapping HTML `<div>`, NOT on the SVG element. CSS transform on
 * a regular block-level element with `transform-origin: center`
 * Just Works in every browser; we deliberately avoid the
 * SVG-coordinate-system tax (transform-box / fill-box quirks) that
 * killed the atom animation across multiple iterations.
 */
const StarburstLoader = React.forwardRef<HTMLDivElement, StarburstLoaderProps>(
  (
    {
      size = 64,
      color = '#1F1A14',
      centerColor = '#E8743C',
      className,
      'aria-label': ariaLabel = 'Loading',
    },
    ref,
  ) => {
    return (
      <div
        ref={ref}
        role="status"
        aria-label={ariaLabel}
        className={cn(
          'inline-flex items-center justify-center origin-center animate-starburst-pulse',
          className,
        )}
        style={{ width: size, height: size }}
      >
        <Starburst size={size} color={color} centerColor={centerColor} />
      </div>
    );
  },
);
StarburstLoader.displayName = 'StarburstLoader';

export { StarburstLoader };
