import * as React from 'react';
import { cn } from '@/lib/utils';
import { Eyebrow } from './eyebrow';

export interface SectionHeadProps extends React.HTMLAttributes<HTMLDivElement> {
  eyebrow: string;
  heading: React.ReactNode;
  sub?: string;
}

const SectionHead = React.forwardRef<HTMLDivElement, SectionHeadProps>(
  ({ className, eyebrow, heading, sub, ...props }, ref) => {
    return (
      <div
        ref={ref}
        className={cn(
          // Stack vertically on mobile so the sub paragraph wraps inside the
          // viewport; row layout with right-aligned sub kicks in at md+.
          'flex flex-col md:flex-row md:items-end md:justify-between gap-4 md:gap-8 mb-8 md:mb-12',
          className,
        )}
        {...props}
      >
        <div className="min-w-0">
          <Eyebrow tone="teal" prefix="none" className="mb-3">
            {eyebrow}
          </Eyebrow>
          <h2 className="font-serif font-bold text-[32px] md:text-[44px] leading-[1.05] md:leading-none tracking-[-0.02em] font-fraunces-display-soft [&_em]:italic [&_em]:text-orange [&_em]:font-fraunces-display-soft">
            {heading}
          </h2>
        </div>
        {sub && (
          <p className="text-[14px] md:text-[15px] text-charcoal-soft md:max-w-[380px] md:text-right md:shrink-0">
            {sub}
          </p>
        )}
      </div>
    );
  },
);
SectionHead.displayName = 'SectionHead';

export { SectionHead };
