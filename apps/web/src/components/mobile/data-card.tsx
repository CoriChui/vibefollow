/**
 * DataCard — table-row-as-card primitive for the <md mobile shell.
 *
 * Compound component. Composes four optional slots:
 *   <DataCard.Primary>     larger heading-like text
 *   <DataCard.Secondary>   muted supporting line
 *   <DataCard.Meta>        monospace small-print (engagement, status)
 *   <DataCard.Actions>     docked top-right (menu, kebab)
 *
 * Whole-card tap fires `onClick` (44px min touch target via min-h-11). Taps
 * that originate inside the Actions slot are NOT forwarded — row actions
 * stay independent of "open detail" semantics. Used to replace table rows
 * at <md per locked decision #4 of the mobile UI/UX plan.
 */

import * as React from 'react';
import { cn } from '@/lib/utils';

const ACTIONS_MARKER = 'data-card-actions';

export interface DataCardProps {
  onClick?: () => void;
  /** Accessible label for screen-readers when onClick is set. */
  ariaLabel?: string;
  children: React.ReactNode;
  className?: string;
}

function DataCardRoot({ onClick, ariaLabel, children, className }: DataCardProps) {
  const interactive = typeof onClick === 'function';

  function handleClick(e: React.MouseEvent<HTMLDivElement>) {
    if (!interactive) return;
    // Suppress when the tap originates inside the Actions slot.
    const target = e.target as HTMLElement | null;
    if (target?.closest(`[${ACTIONS_MARKER}]`)) return;
    onClick?.();
  }

  function handleKey(e: React.KeyboardEvent<HTMLDivElement>) {
    if (!interactive) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onClick?.();
    }
  }

  return (
    <div
      role={interactive ? 'button' : undefined}
      tabIndex={interactive ? 0 : undefined}
      aria-label={interactive ? ariaLabel : undefined}
      onClick={interactive ? handleClick : undefined}
      onKeyDown={interactive ? handleKey : undefined}
      className={cn(
        // Surface
        'relative border-[1.5px] border-charcoal bg-paper rounded-card',
        // Spacing + 44px min touch target via min-h-11
        'p-4 min-h-11',
        // Layout: stack the children vertically, Actions docks absolutely
        'flex flex-col gap-1.5',
        // Interactive affordance
        interactive && 'cursor-pointer hover:bg-cream-warm transition-colors',
        interactive &&
          'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-charcoal',
        className,
      )}
    >
      {children}
    </div>
  );
}

function Primary({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        'font-serif font-semibold text-[16px] leading-tight text-charcoal truncate',
        className,
      )}
    >
      {children}
    </div>
  );
}

function Secondary({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('text-[13px] text-charcoal-soft leading-snug', className)}>{children}</div>
  );
}

function Meta({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        'font-mono text-[11px] uppercase tracking-[0.12em] text-charcoal-soft',
        className,
      )}
    >
      {children}
    </div>
  );
}

function Actions({ children, className }: { children: React.ReactNode; className?: string }) {
  // The `data-card-actions` marker lets DataCardRoot's onClick handler
  // ignore taps that originated inside this slot. We also `stopPropagation`
  // on click here as a safety net: some portal-based components (Radix
  // DropdownMenuTrigger) capture pointer events before the synthetic React
  // click reaches the card root, and not every browser/test runner honours
  // `closest()` traversal across portal mount boundaries.
  const markerProp: Record<string, ''> = { [ACTIONS_MARKER]: '' };
  function stop(e: React.MouseEvent<HTMLDivElement> | React.KeyboardEvent<HTMLDivElement>) {
    e.stopPropagation();
  }
  return (
    <div
      {...markerProp}
      onClick={stop}
      onKeyDown={stop}
      className={cn('absolute top-3 right-3 flex items-center gap-1', className)}
    >
      {children}
    </div>
  );
}

export const DataCard = Object.assign(DataCardRoot, {
  Primary,
  Secondary,
  Meta,
  Actions,
});
