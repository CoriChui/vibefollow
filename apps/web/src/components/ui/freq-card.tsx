import * as React from 'react';
import { cn } from '@/lib/utils';

export interface FreqCardProps extends React.HTMLAttributes<HTMLDivElement> {
  name: string;
  frequency: string;
  meta: string;
  description: string;
  selected: boolean;
}

const FreqCard = React.forwardRef<HTMLDivElement, FreqCardProps>(
  ({ className, name, frequency, meta, description, selected, onClick, ...props }, ref) => {
    return (
      <div
        ref={ref}
        role="button"
        tabIndex={0}
        onClick={onClick}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onClick?.(e as unknown as React.MouseEvent<HTMLDivElement>);
          }
        }}
        aria-pressed={selected}
        className={cn(
          'border-[1.5px] border-charcoal rounded-[16px] p-6 cursor-pointer relative transition-all duration-200',
          'motion-safe:hover:-translate-y-0.5 motion-safe:hover:shadow-stamp',
          selected ? 'bg-orange text-cream shadow-stamp' : 'bg-cream text-charcoal',
          className,
        )}
        {...props}
      >
        {/* Radio dot */}
        <div
          className={cn(
            'w-[18px] h-[18px] rounded-full border-[1.5px] mb-4 relative',
            selected ? 'border-cream bg-cream' : 'border-charcoal bg-cream',
          )}
        >
          {selected && <span className="absolute inset-[3px] rounded-full bg-orange" />}
        </div>

        {/* Name */}
        <div className="font-serif font-bold text-[22px] mb-2 [font-variation-settings:'opsz'_22,'SOFT'_50]">
          {name}
        </div>

        {/* Frequency + meta */}
        <div
          className={cn(
            'font-mono text-[13px] font-medium mb-3',
            selected ? 'text-cream' : 'text-teal-deep',
          )}
        >
          {frequency}
          <br />
          <span className={cn('font-normal', selected ? 'text-cream/70' : 'text-charcoal-soft')}>
            {meta}
          </span>
        </div>

        {/* Description */}
        <div
          className={cn(
            'text-[13px] leading-[1.5]',
            selected ? 'text-cream/85' : 'text-charcoal-soft',
          )}
        >
          {description}
        </div>
      </div>
    );
  },
);
FreqCard.displayName = 'FreqCard';

export { FreqCard };
