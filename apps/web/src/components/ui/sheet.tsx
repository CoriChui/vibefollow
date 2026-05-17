// shadcn-ui v2 New York preset; right-anchored Sheet variant — mirror dialog.tsx file shape
import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { cn } from '@/lib/utils';

const Sheet = DialogPrimitive.Root;

const SheetTrigger = DialogPrimitive.Trigger;

const SheetPortal = DialogPrimitive.Portal;

const SheetClose = DialogPrimitive.Close;

const SheetOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      'fixed inset-0 z-50 bg-black/60 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
      className,
    )}
    {...props}
  />
));
SheetOverlay.displayName = DialogPrimitive.Overlay.displayName;

export type SheetSide = 'right' | 'bottom';

interface SheetContentProps extends React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> {
  /**
   * When `false`, render WITHOUT the dark backdrop overlay so the rest of
   * the page (sidebar, nav) stays visible and interactive — the panel sits
   * alongside the page rather than over it. Pair with `modal={false}` on
   * the parent `<Sheet>`. Default `true` (modal dialog behavior).
   */
  modal?: boolean;
  /**
   * Anchor edge. Defaults to `'right'` to preserve the existing right-side
   * slide-over behaviour used by the chat panel. `'bottom'` produces a
   * bottom sheet that slides up — used for mobile sheets (see M4 chat
   * refit) and the bottom action sheet pattern.
   */
  side?: SheetSide;
  /**
   * Optional snap points for the bottom-side sheet, expressed as fractions
   * of the viewport height (0–1). When provided, the sheet height is
   * pinned to the first snap point on open. Currently advisory — the
   * actual snap interaction lands with M4; M0 ships the prop surface
   * so call sites can target it without further refactor.
   */
  snapPoints?: ReadonlyArray<number>;
}

const SIDE_RIGHT_CLASSES = cn(
  'fixed right-0 top-0 z-50 h-full w-full sm:max-w-[480px]',
  'bg-cream border-l border-charcoal shadow-xl',
  'duration-300',
  'data-[state=open]:animate-in data-[state=closed]:animate-out',
  'data-[state=open]:slide-in-from-right data-[state=closed]:slide-out-to-right',
  'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
  'flex flex-col',
);

const SIDE_BOTTOM_CLASSES = cn(
  // Bottom-anchored full-width sheet capped to viewport height.
  'fixed left-0 right-0 bottom-0 z-50 w-full max-h-[92dvh]',
  'bg-cream border-t-[1.5px] border-charcoal rounded-t-[20px] shadow-2xl',
  'duration-200 will-change-transform',
  'data-[state=open]:animate-in data-[state=closed]:animate-out',
  'data-[state=open]:slide-in-from-bottom data-[state=closed]:slide-out-to-bottom',
  'flex flex-col',
  'pb-[env(safe-area-inset-bottom)]',
);

const SheetContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  SheetContentProps
>(({ className, children, modal = true, side = 'right', snapPoints, ...props }, ref) => {
  // Compute a starting height for bottom sheets from the first snap point.
  // Heuristic only — full snap behaviour ships in M4.
  const bottomStyle =
    side === 'bottom' && snapPoints && snapPoints.length > 0
      ? { height: `${Math.round(snapPoints[0] * 100)}dvh` }
      : undefined;
  return (
    <SheetPortal>
      {modal && <SheetOverlay />}
      <DialogPrimitive.Content
        ref={ref}
        className={cn(side === 'bottom' ? SIDE_BOTTOM_CLASSES : SIDE_RIGHT_CLASSES, className)}
        style={bottomStyle}
        {...props}
      >
        {children}
      </DialogPrimitive.Content>
    </SheetPortal>
  );
});
SheetContent.displayName = DialogPrimitive.Content.displayName;

const SheetHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      'flex items-center justify-between px-5 py-4 border-b border-charcoal shrink-0',
      className,
    )}
    {...props}
  />
);
SheetHeader.displayName = 'SheetHeader';

const SheetBody = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('flex-1 overflow-y-auto', className)} {...props} />
);
SheetBody.displayName = 'SheetBody';

const SheetFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      'flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2 px-5 py-4',
      className,
    )}
    {...props}
  />
);
SheetFooter.displayName = 'SheetFooter';

const SheetTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn('text-base font-semibold leading-none tracking-tight text-charcoal', className)}
    {...props}
  />
));
SheetTitle.displayName = DialogPrimitive.Title.displayName;

const SheetDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn('text-sm text-muted-foreground', className)}
    {...props}
  />
));
SheetDescription.displayName = DialogPrimitive.Description.displayName;

export {
  Sheet,
  SheetPortal,
  SheetOverlay,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetBody,
  SheetFooter,
  SheetTitle,
  SheetDescription,
};
