import * as React from 'react';
import { cn } from '@/lib/utils';

export interface EmptyCardProps extends React.HTMLAttributes<HTMLDivElement> {
  illustration?: React.ReactNode;
  heading: React.ReactNode;
  description: string;
  cta?: React.ReactNode;
}

const EmptyCard = React.forwardRef<HTMLDivElement, EmptyCardProps>(
  ({ className, illustration, heading, description, cta, ...props }, ref) => {
    return (
      <div
        ref={ref}
        className={cn(
          'bg-cream-warm border-[1.5px] border-dashed border-line-strong rounded-card px-6 py-12 text-center relative overflow-hidden',
          className,
        )}
        {...props}
      >
        {illustration && (
          <div className="w-[120px] h-[120px] mx-auto mb-4 motion-safe:animate-drift">
            {illustration}
          </div>
        )}
        <div className="font-serif font-bold text-[24px] mb-2 [font-variation-settings:'opsz'_24,'SOFT'_50] [&_em]:italic [&_em]:text-orange [&_em]:[font-variation-settings:'opsz'_24,'SOFT'_100]">
          {heading}
        </div>
        <p className="text-[14px] text-charcoal-soft max-w-[380px] mx-auto mb-5 leading-[1.55]">
          {description}
        </p>
        {cta && <div>{cta}</div>}
      </div>
    );
  },
);
EmptyCard.displayName = 'EmptyCard';

export { EmptyCard };
