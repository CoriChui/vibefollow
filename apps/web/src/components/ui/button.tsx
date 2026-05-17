import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default:
          'border-[1.5px] border-charcoal bg-cream text-charcoal rounded-pill hover:bg-cream-deep',
        primary:
          'bg-charcoal text-cream border-[1.5px] border-charcoal rounded-pill hover:bg-charcoal-soft',
        orange:
          'bg-orange text-cream border-[1.5px] border-orange-deep rounded-pill hover:bg-orange-deep',
        destructive: 'bg-rust text-cream border-[1.5px] border-rust rounded-pill hover:bg-rust/90',
        ghost: 'border-0 hover:bg-cream-warm rounded-pill',
        link: 'text-charcoal underline-offset-4 hover:underline',
        outline:
          'border-[1.5px] border-charcoal bg-cream text-charcoal rounded-pill hover:bg-cream-deep',
        secondary:
          'bg-cream-warm text-charcoal border-[1.5px] border-charcoal rounded-pill hover:bg-cream-deep',
      },
      size: {
        default: 'px-4 py-2 text-sm',
        /**
         * Desktop-only. ~32px height — does not meet the WCAG 44×44 touch
         * target floor. Use `size="touch"` instead on any surface that may
         * be tapped on a touchscreen (mobile shell, sheets, drawers).
         */
        sm: 'px-3 py-1.5 text-xs',
        lg: 'px-5 py-2.5 text-base',
        icon: 'size-9 grid place-items-center',
        /**
         * 44px-tall touch target — meets the WCAG mobile minimum. Defaulted
         * to in primary mobile affordances (sheet "Continue", drawer items,
         * inline composer send buttons).
         */
        touch: 'h-11 px-4 text-[14px]',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />
    );
  },
);
Button.displayName = 'Button';

export { Button, buttonVariants };
