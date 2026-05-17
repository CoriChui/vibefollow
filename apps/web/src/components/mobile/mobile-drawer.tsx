/**
 * MobileDrawer — slide-in nav drawer for the <md mobile shell.
 *
 * Backed by Radix Dialog so we inherit focus trap, ESC-to-close,
 * tap-outside-closes, and accessible labelling for free. Visually
 * left-anchored, 80% of the viewport width capped at 320px.
 *
 * Body scroll lock is applied while open and restored on close — we
 * mutate `document.documentElement.style.overflow` directly so cleanup
 * is robust against unmount even if state-management gets confused.
 *
 * Caller supplies the nav body via `children` — the desktop sidebar's
 * NavLink list lives in `DashboardLayout`, not here.
 */

import { useEffect } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { cn } from '@/lib/utils';

export interface MobileDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Accessible label for screen-readers. */
  ariaLabel?: string;
  children: React.ReactNode;
  className?: string;
}

export function MobileDrawer({
  open,
  onOpenChange,
  ariaLabel = 'Navigation',
  children,
  className,
}: MobileDrawerProps) {
  // Body scroll lock — restore the previous overflow value on close /
  // unmount so we never leave the page in a non-scrollable state.
  useEffect(() => {
    if (!open) return;
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = 'hidden';
    return () => {
      root.style.overflow = previous;
    };
  }, [open]);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          className={cn(
            'fixed inset-0 z-50 bg-black/60',
            'data-[state=open]:animate-in data-[state=closed]:animate-out',
            'data-[state=open]:fade-in-0 data-[state=closed]:fade-out-0',
          )}
        />
        <DialogPrimitive.Content
          aria-label={ariaLabel}
          className={cn(
            // Left-anchored, full-height, capped width
            'fixed left-0 top-0 z-50 h-[100dvh] w-[80vw] max-w-[320px]',
            // Surface
            'bg-cream border-r-[1.5px] border-charcoal shadow-xl',
            // Slide animation — transform only, <200ms, GPU-accelerated
            'duration-200 will-change-transform',
            'data-[state=open]:animate-in data-[state=closed]:animate-out',
            'data-[state=open]:slide-in-from-left data-[state=closed]:slide-out-to-left',
            // Layout — flex column so callers can use a flex-1 nav body
            'flex flex-col',
            // Honour iOS notch / home-bar safe areas
            'pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]',
            className,
          )}
        >
          {/* Radix requires a Title for accessibility; visually hidden. */}
          <DialogPrimitive.Title className="sr-only">{ariaLabel}</DialogPrimitive.Title>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
