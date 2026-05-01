import * as React from 'react';
import { cn } from '@/lib/utils';

export interface EyebrowProps extends React.HTMLAttributes<HTMLDivElement> {
  tone?: 'rust' | 'teal';
  prefix?: 'rule' | 'arrow' | 'none';
}

const toneClasses: Record<NonNullable<EyebrowProps['tone']>, string> = {
  rust: 'text-rust',
  teal: 'text-teal-deep',
};

const Eyebrow = React.forwardRef<HTMLDivElement, EyebrowProps>(
  ({ className, tone = 'rust', prefix = 'rule', children, ...props }, ref) => {
    return (
      <div
        ref={ref}
        className={cn(
          'inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.22em]',
          toneClasses[tone],
          className,
        )}
        {...props}
      >
        {prefix === 'rule' && (
          <span
            className={cn('flex-none w-7 h-[1.5px]', tone === 'teal' ? 'bg-teal-deep' : 'bg-rust')}
          />
        )}
        {prefix === 'arrow' && <span className="flex-none">&#8627;&nbsp;</span>}
        {children}
      </div>
    );
  },
);
Eyebrow.displayName = 'Eyebrow';

export { Eyebrow };
