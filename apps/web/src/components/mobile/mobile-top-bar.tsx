/**
 * MobileTopBar — sticky context bar for the <md mobile shell.
 *
 * Replaces the desktop sidebar's role of "always visible context" on
 * narrow viewports. Three slots:
 *   - left: hamburger button (opens the MobileDrawer via onMenuClick)
 *   - center: current project name + dropdown to switch projects
 *   - right: optional action slot (page-specific, e.g. "+ New")
 *
 * Honours `env(safe-area-inset-top)` so the bar doesn't slide under the
 * iOS notch. Subtle backdrop blur softens the page content underneath.
 */

import { Link } from 'react-router';
import { cn } from '@/lib/utils';

export interface MobileTopBarProps {
  projectName: string | null;
  projectInitial: string;
  onMenuClick: () => void;
  /** Optional action slot rendered on the right (page-level affordance). */
  rightSlot?: React.ReactNode;
  className?: string;
}

export function MobileTopBar({
  projectName,
  projectInitial,
  onMenuClick,
  rightSlot,
  className,
}: MobileTopBarProps) {
  return (
    <header
      className={cn(
        // Sticky at the top, above page content.
        'sticky top-0 z-40',
        // Respect the iOS notch.
        'pt-[env(safe-area-inset-top)]',
        // Surface + bottom rule.
        'bg-cream/85 supports-[backdrop-filter]:backdrop-blur border-b-[1.5px] border-charcoal',
        className,
      )}
    >
      <div className="flex items-center gap-2 px-3 h-12">
        {/* Hamburger — 44×44 touch target via h-11 w-11 (44px). */}
        <button
          type="button"
          onClick={onMenuClick}
          aria-label="Open navigation"
          className="h-11 w-11 -ml-2 grid place-items-center rounded-pill text-charcoal hover:bg-cream-warm transition-colors"
        >
          <HamburgerIcon />
        </button>

        {/* Center: project pill linking to the picker. Mirrors the desktop
            sidebar's "Switch project" affordance. We deliberately use a
            distinct accessible name ("Active project, switch") so the
            existing desktop-sidebar test queries (which look for a single
            "Switch project" link) don't collide with this mobile element
            when both are present in JSDOM. */}
        <Link
          to="/projects"
          aria-label={`Active project ${projectName ?? ''}, switch`.trim()}
          className="flex-1 min-w-0 flex items-center gap-2 px-2 h-9 border-[1.5px] border-charcoal bg-cream-warm rounded-pill no-underline text-charcoal hover:bg-cream-deep transition-colors"
        >
          <span
            className="w-6 h-6 rounded-full bg-orange text-cream grid place-items-center font-serif font-bold text-[12px] flex-none"
            aria-hidden="true"
          >
            {projectInitial}
          </span>
          <span className="text-[13px] truncate flex-1">{projectName ?? '…'}</span>
          <span className="text-[10px] opacity-60 flex-none" aria-hidden="true">
            ▾
          </span>
        </Link>

        {/* Right: optional page-level action. Reserved 44px slot if empty
            keeps the centre block visually centred. */}
        <div className="flex-none min-w-11 flex items-center justify-end">{rightSlot}</div>
      </div>
    </header>
  );
}

function HamburgerIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <line x1="3" y1="6" x2="17" y2="6" />
      <line x1="3" y1="10" x2="17" y2="10" />
      <line x1="3" y1="14" x2="17" y2="14" />
    </svg>
  );
}
