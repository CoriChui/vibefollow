import * as React from 'react';
import { cn } from '@/lib/utils';

export interface StatBlockProps extends React.HTMLAttributes<HTMLDivElement> {
  value: React.ReactNode;
  label: string;
}

const StatBlock = React.forwardRef<HTMLDivElement, StatBlockProps>(
  ({ className, value, label, ...props }, ref) => {
    return (
      <div ref={ref} className={cn('border-l-[2.5px] border-charcoal pl-3', className)} {...props}>
        <div className="font-serif font-bold text-[28px] leading-none text-teal-deep">{value}</div>
        <div className="text-[12px] uppercase tracking-[0.06em] text-charcoal-soft mt-[3px]">
          {label}
        </div>
      </div>
    );
  },
);
StatBlock.displayName = 'StatBlock';

export { StatBlock };
