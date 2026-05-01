import * as React from 'react';
import { cn } from '@/lib/utils';

export interface DotsLoaderProps {
  size?: number;
  className?: string;
  'aria-label'?: string;
}

/**
 * Three-dot rhythm loader in the brand palette (charcoal / teal / orange).
 * Each dot fades on a 1.4s loop, staggered 0.16s apart so the row reads
 * left-to-right as a wave rather than three independent things.
 *
 * Implementation: pure opacity animation on plain HTML elements — no
 * SVG transforms, no transform-box, no SMIL. Works in every browser.
 */
const DotsLoader = React.forwardRef<HTMLDivElement, DotsLoaderProps>(
  ({ size = 12, className, 'aria-label': ariaLabel = 'Loading' }, ref) => {
    return (
      <div
        ref={ref}
        role="status"
        aria-label={ariaLabel}
        className={cn('inline-flex items-center gap-3', className)}
      >
        <span
          className="block rounded-full bg-charcoal animate-dot-fade"
          style={{ width: size, height: size, animationDelay: '0s' }}
        />
        <span
          className="block rounded-full bg-teal animate-dot-fade"
          style={{ width: size, height: size, animationDelay: '0.16s' }}
        />
        <span
          className="block rounded-full bg-orange animate-dot-fade"
          style={{ width: size, height: size, animationDelay: '0.32s' }}
        />
      </div>
    );
  },
);
DotsLoader.displayName = 'DotsLoader';

export { DotsLoader };
