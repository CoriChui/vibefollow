/**
 * IconRail — the 48px icon-only left rail that ships when
 * `founder.chatFirstUiMode === true`. Replaces the 240px labeled
 * sidebar so the chat surface owns the primary canvas. All operational
 * and account routes remain reachable; only the visual treatment
 * changes (icons + native browser tooltips via `title=` instead of
 * labels).
 *
 * The `←` toggle at the bottom flips the founder back to comfort mode
 * (labeled sidebar), which calls AuthContext.setChatFirstUiMode(false)
 * and persists to the backend.
 *
 * Mobile (<md) is unchanged — the existing MobileTopBar + MobileDrawer
 * own the small-viewport surface in chat-first mode the same way they
 * do in comfort mode.
 */

import { Link, NavLink } from 'react-router';
import { useAuth } from '../lib/auth-context';
import { cn } from '../lib/utils';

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
  { to: '/projects/dashboard', label: 'Dashboard', glyph: '◧' },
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
}

export function IconRail({ projectInitial, isAdmin }: Props) {
  const { setChatFirstUiMode } = useAuth();

  async function handleSwitchToComfortMode(): Promise<void> {
    try {
      await setChatFirstUiMode(false);
    } catch {
      // Error surface lives in AuthContext.error; nothing to do locally.
    }
  }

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

      {/* Bottom zone — account + admin + toggle */}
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

        {/* Sidebar mode toggle — flips back to the labeled comfort sidebar. */}
        <button
          type="button"
          onClick={() => void handleSwitchToComfortMode()}
          title="Switch to labeled sidebar"
          aria-label="Switch to labeled sidebar"
          className="w-9 h-9 grid place-items-center rounded-pill text-charcoal-soft hover:bg-cream-warm hover:text-charcoal transition-colors"
        >
          <span aria-hidden="true">←</span>
        </button>
      </div>
    </aside>
  );
}
