import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useAuth } from '../lib/auth-context';
import { getProjects } from '../lib/auth-client';
import { useChatLauncher } from '../lib/chat-launcher';
import { cn } from '../lib/utils';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { MobileDrawer } from './mobile/mobile-drawer';
import { MobileTopBar } from './mobile/mobile-top-bar';
import { MobileChatDock } from './chat/mobile-chat-dock';
import { useIsBelow } from '../lib/viewport';
import { IconRail } from './icon-rail';
import { CommandPalette } from './command-palette';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

/**
 * Routes that DashboardLayout should render without requiring an active
 * project in localStorage. These surfaces apply across the founder's whole
 * workspace (founder-scoped, not project-scoped):
 *   - /projects/billing    — one subscription per founder (Phase 2.5)
 *   - /admin/*             — server-gated by ADMIN_EMAILS, no project ctx
 * Add new prefixes here; the DashboardLayout will stop redirecting to the
 * project picker when the current path matches one of them.
 */
const FOUNDER_SCOPED_ROUTE_PREFIXES: readonly string[] = ['/projects/billing', '/admin'];

/**
 * External documentation site (Mintlify). Surfaced in the sidebar's
 * Account zone so founders can find SDK / webhook docs without leaving
 * the app to search. Opens in a new tab.
 */
const DOCS_URL = 'https://docs.vibefollow.com';

interface NavItem {
  to: string;
  label: string;
  count?: number;
}

// Sidebar surfaces the founder's daily operational pages. With R16 ("single
// home page") the Dashboard is the new landing surface and composes the
// metric strip + queue snippet + inbox snippet onto one canvas; the
// individual routes remain reachable for drill-down via "View all" links and
// the sidebar entries below.
//
// Sequences was removed from the primary nav: the product is positioned
// against founder-authored sequence-building (the "AI employee, not a
// constructor" framing in idea-summary.md). The route is still reachable
// by URL for migration/diagnostics, and the chat agent can still drive
// sequence-level actions via MCP tools when the founder asks.
const OPERATIONAL_ITEMS: NavItem[] = [
  { to: 'dashboard', label: 'Dashboard' },
  { to: 'queue', label: 'Queue' },
  { to: 'replies', label: 'Inbox' },
  { to: 'users', label: 'Users' },
  { to: 'analytics', label: 'Analytics' },
];

export function deriveInitials(name: string | null, email: string): string {
  if (name && name.trim().length > 0) {
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return parts[0][0].toUpperCase();
  }
  // Fallback: first letter of email local-part
  return email.charAt(0).toUpperCase();
}

// Shared nav-link styler so the desktop sidebar and the mobile drawer
// share one render path for the operational nav rows.
function navClass({ isActive }: { isActive: boolean }): string {
  return cn(
    'relative flex items-center justify-between px-3 py-2 rounded-pill text-sm font-medium no-underline transition-colors',
    isActive
      ? 'bg-charcoal text-cream'
      : 'text-charcoal-soft hover:bg-cream-warm hover:text-charcoal',
  );
}

export function DashboardLayout() {
  const { logout, founder, isAdmin, setChatFirstUiMode } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const isFounderScopedRoute = FOUNDER_SCOPED_ROUTE_PREFIXES.some((prefix) =>
    location.pathname.startsWith(prefix),
  );
  const { openChat } = useChatLauncher();
  const isMobile = useIsBelow('md');
  const [projectName, setProjectName] = useState<string | null>(null);
  const [projectInitial, setProjectInitial] = useState<string>('?');
  const [drawerOpen, setDrawerOpen] = useState(false);

  const userName = founder?.name ?? founder?.email ?? null;
  const userInitials = founder ? deriveInitials(founder.name, founder.email) : '?';

  useEffect(() => {
    const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
    if (!projectId) {
      if (isFounderScopedRoute) return;
      void navigate('/projects', { replace: true });
      return;
    }

    getProjects()
      .then((projects) => {
        const active = projects.find((p) => p.id === projectId);
        if (active) {
          setProjectName(active.name);
          setProjectInitial(active.name.charAt(0).toUpperCase());
        } else if (!isFounderScopedRoute) {
          void navigate('/projects', { replace: true });
        }
      })
      .catch(() => {
        // Silently swallow — auth errors handled by Protected
      });
  }, [navigate, isFounderScopedRoute]);

  async function handleLogout() {
    await logout();
    void navigate('/auth/login', { replace: true });
  }

  // Per-founder UI mode. Defaults to chat-first for new founders; founders
  // can flip back to the labeled sidebar via the IconRail's `←` toggle or
  // forward to chat-first via the labeled sidebar's `→` toggle below.
  // While the founder context is still loading, fall back to the labeled
  // sidebar so we never render a blank rail.
  const useChatFirstLayout = founder?.chatFirstUiMode === true;

  async function handleSwitchToChatFirst(): Promise<void> {
    try {
      await setChatFirstUiMode(true);
    } catch {
      // Error surface lives in AuthContext.error; nothing to do locally.
    }
  }

  return (
    <div className="min-h-[100dvh] md:flex bg-cream">
      {useChatFirstLayout && <IconRail projectInitial={projectInitial} isAdmin={isAdmin} />}
      {/* — Desktop sidebar — visible at md+, hidden at <md, AND only when the
            founder hasn't opted into chat-first mode. CSS-driven so the DOM
            is always present in comfort mode (tests target it via aria-labels). */}
      <aside
        className={cn(
          'md:flex w-[240px] flex-none border-r-[1.5px] border-charcoal bg-cream h-[100dvh] sticky top-0 flex-col',
          useChatFirstLayout ? 'hidden' : 'hidden md:flex',
        )}
      >
        {/* — Top zone: workspace context — */}
        <div className="px-5 pt-6 pb-5 border-b-[1.5px] border-charcoal">
          <Link to="/" className="flex items-center gap-2 no-underline text-charcoal">
            <span className="font-serif font-black text-base leading-none">AI Revenue Manager</span>
          </Link>
          <Link
            to="/projects"
            aria-label="Switch project"
            className="mt-4 flex items-center gap-2 px-2 py-2 border-[1.5px] border-charcoal bg-cream-warm rounded-pill no-underline text-charcoal hover:bg-cream-deep transition-colors"
          >
            <span
              className="w-6 h-6 rounded-full bg-orange text-cream grid place-items-center font-serif font-bold text-[12px] flex-none"
              aria-hidden="true"
            >
              {projectInitial}
            </span>
            <span className="text-[13px] truncate flex-1" aria-label="Active project name">
              {projectName ?? '…'}
            </span>
            <span className="text-[10px] opacity-60" aria-hidden="true">
              ▾
            </span>
          </Link>
        </div>

        {/* — Ask AI pill: discoverability for the ⌘K chat slide-over.
              At <md the same surface ships as a bottom-sheet entry inside
              the mobile drawer (M4 — chat sheet). */}
        <div className="px-3 pt-4">
          <button
            type="button"
            onClick={openChat}
            aria-label="Ask anything (Cmd+K)"
            className="w-full flex items-center gap-2 px-3 py-2 border-[1.5px] border-charcoal bg-paper rounded-pill text-charcoal hover:bg-cream-warm transition-colors"
          >
            <span aria-hidden="true" className="text-base leading-none">
              💬
            </span>
            <span className="flex-1 text-left text-sm text-charcoal-soft">Ask anything…</span>
            <kbd
              className="font-mono text-[10px] leading-none px-1.5 py-1 border border-line rounded text-charcoal-soft"
              aria-hidden="true"
            >
              ⌘K
            </kbd>
          </button>
        </div>

        {/* — Middle zone: operational nav. flex-1 + min-h-0 so this section
              soaks up extra space and the Account zone stays anchored to the
              bottom; overflow-y-auto so very long nav lists scroll inside the
              sidebar instead of pushing the Account zone off-screen. */}
        <nav
          className="px-3 py-4 flex flex-col gap-1 flex-1 min-h-0 overflow-y-auto"
          aria-label="Dashboard navigation"
        >
          {OPERATIONAL_ITEMS.map((item) => (
            <NavLink key={item.to} to={`/projects/${item.to}`} className={navClass}>
              <span>{item.label}</span>
              {item.count != null && (
                <span className="font-mono text-[11px] opacity-75">{item.count}</span>
              )}
            </NavLink>
          ))}
        </nav>

        {/* — Bottom zone: admin + account. flex-none keeps it at its natural
              height and the parent's flex column with `flex-1` on the nav above
              pushes this against the bottom edge of the sidebar. */}
        <div className="flex-none px-3 py-4 border-t-[1.5px] border-charcoal">
          <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft px-3 mb-2">
            Account
          </div>

          <NavLink to="/projects/billing" className={navClass}>
            Billing
          </NavLink>

          <NavLink to="/projects/settings" className={navClass}>
            Settings
          </NavLink>

          <a
            href={DOCS_URL}
            target="_blank"
            rel="noopener"
            className="relative flex items-center justify-between px-3 py-2 rounded-pill text-sm font-medium no-underline text-charcoal-soft hover:bg-cream-warm hover:text-charcoal transition-colors"
          >
            <span>Documentation</span>
            <span className="text-[10px] opacity-60" aria-hidden="true">
              ↗
            </span>
          </a>

          {isAdmin && (
            <NavLink to="/admin/cogs" className={navClass}>
              <span>Admin · COGS</span>
            </NavLink>
          )}

          {/* Switch to chat-first mode (icon-only rail + chat surface as
              the primary canvas). Symmetric to the IconRail's `←` toggle.
              Hidden in chat-first mode because the rail owns the switch. */}
          <button
            type="button"
            onClick={() => void handleSwitchToChatFirst()}
            aria-label="Switch to chat-first layout"
            className="mt-2 w-full flex items-center justify-between px-3 py-2 rounded-pill text-sm font-medium text-charcoal-soft hover:bg-cream-warm hover:text-charcoal transition-colors"
          >
            <span>Chat-first layout</span>
            <span className="text-[10px] opacity-60" aria-hidden="true">
              →
            </span>
          </button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="Account menu"
                className="mt-2 w-full flex items-center gap-2 px-2 py-2 rounded-pill hover:bg-cream-warm transition-colors"
              >
                <span className="w-9 h-9 rounded-full border-[1.5px] border-charcoal bg-teal grid place-items-center font-serif text-cream font-bold text-sm flex-none">
                  {userInitials}
                </span>
                <span className="flex-1 text-left text-sm text-charcoal truncate">
                  {userName ?? 'Account'}
                </span>
                <span className="text-[10px] opacity-60" aria-hidden="true">
                  ▾
                </span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" side="top">
              <DropdownMenuItem onSelect={() => void handleLogout()}>Logout</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </aside>

      {/* — Mobile shell — visible at <md, hidden at md+. The drawer hosts
            the same nav items as the desktop sidebar so behaviour is
            consistent across breakpoints. */}
      <div className="md:hidden">
        <MobileTopBar
          projectName={projectName}
          projectInitial={projectInitial}
          onMenuClick={() => setDrawerOpen(true)}
        />
        <MobileDrawer open={drawerOpen} onOpenChange={setDrawerOpen} ariaLabel="Mobile navigation">
          <div className="px-5 pt-5 pb-4 border-b-[1.5px] border-charcoal">
            <Link
              to="/"
              className="flex items-center gap-2 no-underline text-charcoal"
              onClick={() => setDrawerOpen(false)}
            >
              <span className="font-serif font-black text-base leading-none">
                AI Revenue Manager
              </span>
            </Link>
          </div>

          {/* — "Ask anything" launcher intentionally omitted from the
                mobile drawer: the persistent `<MobileChatDock>` at the
                bottom of the viewport IS the launcher at <md (Slack/
                Discord-style pattern). The desktop sidebar still ships
                the pill above for ⌘K discoverability. */}

          <nav
            className="px-3 py-4 flex flex-col gap-1 flex-1 min-h-0 overflow-y-auto"
            aria-label="Mobile dashboard navigation"
          >
            {OPERATIONAL_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={`/projects/${item.to}`}
                className={navClass}
                onClick={() => setDrawerOpen(false)}
              >
                <span>{item.label}</span>
                {item.count != null && (
                  <span className="font-mono text-[11px] opacity-75">{item.count}</span>
                )}
              </NavLink>
            ))}
          </nav>
          <div className="flex-none px-3 py-4 border-t-[1.5px] border-charcoal">
            <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft px-3 mb-2">
              Account
            </div>
            <NavLink
              to="/projects/billing"
              className={navClass}
              onClick={() => setDrawerOpen(false)}
            >
              Billing
            </NavLink>
            <NavLink
              to="/projects/settings"
              className={navClass}
              onClick={() => setDrawerOpen(false)}
            >
              Settings
            </NavLink>
            <a
              href={DOCS_URL}
              target="_blank"
              rel="noopener"
              onClick={() => setDrawerOpen(false)}
              className="relative flex items-center justify-between px-3 py-2 rounded-pill text-sm font-medium no-underline text-charcoal-soft hover:bg-cream-warm hover:text-charcoal transition-colors"
            >
              <span>Documentation</span>
              <span className="text-[10px] opacity-60" aria-hidden="true">
                ↗
              </span>
            </a>
            {isAdmin && (
              <NavLink to="/admin/cogs" className={navClass} onClick={() => setDrawerOpen(false)}>
                <span>Admin · COGS</span>
              </NavLink>
            )}
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="mt-2 w-full flex items-center gap-2 px-3 py-2 rounded-pill text-sm font-medium text-charcoal-soft hover:bg-cream-warm hover:text-charcoal transition-colors"
            >
              <span className="w-7 h-7 rounded-full border-[1.5px] border-charcoal bg-teal grid place-items-center font-serif text-cream font-bold text-[12px] flex-none">
                {userInitials}
              </span>
              <span className="flex-1 text-left truncate">{userName ?? 'Account'}</span>
              <span className="text-[11px] uppercase tracking-[0.12em]">Logout</span>
            </button>
          </div>
        </MobileDrawer>
      </div>

      {/* — Main content — at <md the persistent `<MobileChatDock>` sits
            fixed at the bottom of the viewport. Pad the main column by
            the dock height plus the iOS bottom safe-area inset so the
            last row of page content is never occluded. Desktop is
            unaffected. */}
      <main
        className="flex-1 min-w-0 overflow-x-hidden"
        style={isMobile ? { paddingBottom: 'calc(56px + env(safe-area-inset-bottom))' } : undefined}
      >
        <Outlet />
      </main>

      {/* — Mobile chat dock — persistent floating composer at <md. The
            component is itself md:hidden so this mount is safe at all
            breakpoints; the `isMobile` guard avoids the React tree churn
            of a no-op render on desktop. */}
      {isMobile && <MobileChatDock />}

      {/* — Global ⌘K palette — always mounted; opens itself on the
            keyboard shortcut and stays hidden otherwise. Available to
            founders in both chat-first and comfort modes. */}
      <CommandPalette />
    </div>
  );
}
