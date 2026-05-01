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
        className={cn('flex items-end justify-between gap-8 mb-12', className)}
        {...props}
      >
        <div>
          <Eyebrow tone="teal" prefix="none" className="mb-3">
            {eyebrow}
          </Eyebrow>
          <h2 className="font-serif font-bold text-[44px] leading-none tracking-[-0.02em] font-fraunces-display-soft [&_em]:italic [&_em]:text-orange [&_em]:font-fraunces-display-soft">
            {heading}
          </h2>
        </div>
        {sub && (
          <p className="text-[15px] text-charcoal-soft max-w-[380px] text-right shrink-0">{sub}</p>
        )}
      </div>
    );
  },
);
SectionHead.displayName = 'SectionHead';

export { SectionHead };
