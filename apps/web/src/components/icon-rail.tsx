/**
 * IconRail — the 48px icon-only left rail used by every authed founder
 * on desktop. Single-mode UI: there's no labeled comfort sidebar to
 * toggle to anymore (UX feedback 2026-05-21 — toggling created
 * needless friction). The `Founder.chatFirstUiMode` flag stays in the
 * DB as a future feature-flag, but the runtime UI no longer reads it.
 *
 * Mobile (<md) is unchanged — the existing MobileTopBar + MobileDrawer
 * own the small-viewport surface.
 */

import { Link, NavLink } from 'react-router';
import { cn } from '../lib/utils';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';

const DOCS_URL = 'https://docs.vibefollow.com';

interface RailItem {
  to: string;
  label: string;
  /** Glyph rendered inside the icon button. Aria-hidden — label drives a11y. */
  glyph: string;
  /** Optional external href (overrides `to`); opens in a new tab. */
  href?: string;
}

const OPERATIONAL_RAIL: RailItem[] = [
  { to: '/projects/dashboard', label: 'Home', glyph: '◧' },
  { to: '/projects/queue', label: 'Queue', glyph: '☰' },
  { to: '/projects/replies', label: 'Inbox', glyph: '✉' },
  { to: '/projects/users', label: 'Users', glyph: '◉' },
  { to: '/projects/analytics', label: 'Analytics', glyph: '⌭' },
];

const ACCOUNT_RAIL: RailItem[] = [
  { to: '/projects/billing', label: 'Billing', glyph: '⊟' },
  { to: '/projects/settings', label: 'Settings', glyph: '⚙' },
  { to: '#docs', label: 'Documentation', glyph: '?', href: DOCS_URL },
];

function railClass({ isActive }: { isActive: boolean }): string {
  return cn(
    'w-9 h-9 grid place-items-center rounded-pill text-base transition-colors no-underline',
    isActive
      ? 'bg-charcoal text-cream'
      : 'text-charcoal-soft hover:bg-cream-warm hover:text-charcoal',
  );
}

interface Props {
  projectInitial: string;
  isAdmin: boolean;
  /** Two-letter initials for the founder avatar at the bottom. */
  userInitials: string;
  /** Tooltipped display name on the avatar (e.g. "Konstantin Tsoy" or email). */
  userName: string | null;
  onLogout: () => void;
}

export function IconRail({ projectInitial, isAdmin, userInitials, userName, onLogout }: Props) {
  return (
    <aside
      aria-label="Primary navigation"
      className="hidden md:flex w-12 flex-none border-r-[1.5px] border-charcoal bg-cream h-[100dvh] sticky top-0 flex-col items-center"
    >
      {/* Top zone — project switcher avatar */}
      <div className="pt-4 pb-3 border-b-[1.5px] border-charcoal w-full grid place-items-center">
        <Link
          to="/projects"
          title="Switch project"
          aria-label="Switch project"
          className="w-8 h-8 rounded-full border-[1.5px] border-charcoal bg-orange text-cream grid place-items-center font-serif font-bold text-[12px] no-underline"
        >
          {projectInitial}
        </Link>
      </div>

      {/* Middle zone — operational nav. flex-1 + min-h-0 anchors the bottom group. */}
      <nav
        className="flex-1 min-h-0 overflow-y-auto py-3 flex flex-col items-center gap-2 w-full"
        aria-label="Dashboard navigation"
      >
        {OPERATIONAL_RAIL.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            className={railClass}
            title={item.label}
            aria-label={item.label}
          >
            <span aria-hidden="true">{item.glyph}</span>
          </NavLink>
        ))}
      </nav>

      {/* Bottom zone — account + admin */}
      <div className="flex-none border-t-[1.5px] border-charcoal w-full py-3 flex flex-col items-center gap-2">
        {ACCOUNT_RAIL.map((item) =>
          item.href ? (
            <a
              key={item.to}
              href={item.href}
              target="_blank"
              rel="noopener"
              title={`${item.label} ↗`}
              aria-label={item.label}
              className="w-9 h-9 grid place-items-center rounded-pill text-base text-charcoal-soft hover:bg-cream-warm hover:text-charcoal transition-colors no-underline"
            >
              <span aria-hidden="true">{item.glyph}</span>
            </a>
          ) : (
            <NavLink
              key={item.to}
              to={item.to}
              className={railClass}
              title={item.label}
              aria-label={item.label}
            >
              <span aria-hidden="true">{item.glyph}</span>
            </NavLink>
          ),
        )}

        {isAdmin && (
          <NavLink
            to="/admin/cogs"
            className={railClass}
            title="Admin · COGS"
            aria-label="Admin · COGS"
          >
            <span aria-hidden="true">⚒</span>
          </NavLink>
        )}

        {/* Founder avatar + account dropdown. Lives in the icon rail
            now that the labeled sidebar is gone — desktop founders
            still need a logout affordance, but we keep it minimal
            (initials in a teal circle, dropdown for the single
            'Sign out' action). */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              title={userName ?? 'Account'}
              aria-label="Account menu"
              className="w-8 h-8 mt-1 rounded-full border-[1.5px] border-charcoal bg-teal grid place-items-center font-serif text-cream font-bold text-[12px] hover:opacity-90 transition-opacity"
            >
              {userInitials}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="right">
            <DropdownMenuItem onSelect={onLogout}>Sign out</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </aside>
  );
}
