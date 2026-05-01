import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const pillVariants = cva(
  'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-pill text-[11px] font-medium uppercase tracking-wide border-[1.5px] whitespace-nowrap',
  {
    variants: {
      variant: {
        default: 'border-transparent bg-primary text-primary-foreground',
        secondary: 'border-transparent bg-secondary text-secondary-foreground',
        destructive: 'border-transparent bg-destructive text-destructive-foreground',
        outline: 'text-foreground',
        pending: 'text-rust border-rust bg-orange/10',
        approved: 'text-teal-deep border-teal bg-teal/10',
        sent: 'text-charcoal border-charcoal bg-cream-deep',
        skipped: 'text-charcoal-soft border-line-strong bg-transparent',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

const dotColorMap: Record<string, string> = {
  pending: 'bg-orange',
  approved: 'bg-teal',
  sent: 'bg-charcoal',
  skipped: 'bg-charcoal-soft',
};

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof pillVariants> {}

function Pill({ className, variant, children, ...props }: BadgeProps) {
  const dotColor = variant && dotColorMap[variant as string];
  return (
    <span className={cn(pillVariants({ variant }), className)} {...props}>
      {dotColor && (
        <span className={cn('inline-block w-1.5 h-1.5 rounded-full flex-none', dotColor)} />
      )}
      {children}
    </span>
  );
}

/** Backward-compat alias — accepts same props as Pill */
const Badge = Pill;

export { Badge, Pill, pillVariants as badgeVariants };
