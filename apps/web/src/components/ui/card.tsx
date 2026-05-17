import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

/**
 * Card padding convention (Phase M0 of the mobile UX plan):
 *
 *   variant="paper": `p-4 md:p-8` is the new default — 16px on mobile,
 *   32px on tablet+ . The previous convention was `p-8 lg:p-10`, which
 *   wasted vertical real estate on phones. New call sites should reach
 *   for `p-4 md:p-8`; existing call sites that explicitly need denser
 *   tablet/desktop padding may keep their `p-6 lg:p-7` overrides.
 */
const cardVariants = cva('relative border-[1.5px] border-charcoal text-card-foreground', {
  variants: {
    variant: {
      paper: 'bg-paper rounded-card',
      cream: 'bg-paper rounded-card-lg',
      warm: 'bg-cream-warm rounded-card',
      dark: 'bg-charcoal text-cream rounded-card overflow-hidden',
    },
  },
  defaultVariants: {
    variant: 'paper',
  },
});

export interface CardProps
  extends React.HTMLAttributes<HTMLDivElement>, VariantProps<typeof cardVariants> {}

const Card = React.forwardRef<HTMLDivElement, CardProps>(
  ({ className, variant, children, ...props }, ref) => (
    <div ref={ref} className={cn(cardVariants({ variant }), className)} {...props}>
      {variant === 'dark' && (
        <span
          className="pointer-events-none absolute -top-10 -right-10 w-36 h-36 rounded-full opacity-50"
          style={{
            background: 'radial-gradient(circle, #E8743C 0%, transparent 65%)',
          }}
        />
      )}
      {children}
    </div>
  ),
);
Card.displayName = 'Card';

const CardHeader = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('flex flex-col space-y-1.5 p-6', className)} {...props} />
  ),
);
CardHeader.displayName = 'CardHeader';

const CardTitle = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn('font-semibold leading-none tracking-tight', className)}
      {...props}
    />
  ),
);
CardTitle.displayName = 'CardTitle';

const CardDescription = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('text-sm text-muted-foreground', className)} {...props} />
  ),
);
CardDescription.displayName = 'CardDescription';

const CardContent = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('p-6 pt-0', className)} {...props} />
  ),
);
CardContent.displayName = 'CardContent';

const CardFooter = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('flex items-center p-6 pt-0', className)} {...props} />
  ),
);
CardFooter.displayName = 'CardFooter';

export { Card, CardHeader, CardFooter, CardTitle, CardDescription, CardContent, cardVariants };
