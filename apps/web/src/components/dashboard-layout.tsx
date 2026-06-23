import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useAuth } from '../lib/auth-context';
import { getProjects } from '../lib/auth-client';
import { cn } from '../lib/utils';
import { MobileDrawer } from './mobile/mobile-drawer';
import { MobileTopBar } from './mobile/mobile-top-bar';
import { MobileChatDock } from './chat/mobile-chat-dock';
import { ChatSlideOver } from './chat/ChatSlideOver';
import { ExpandingChatDock } from './chat/expanding-chat-dock';
import { useChatLauncher } from '../lib/chat-launcher';
import { useIsBelow } from '../lib/viewport';
import { IconRail } from './icon-rail';
import { CommandPalette } from './command-palette';
import { MailingAddressBanner } from './mailing-address-banner';
import { CrispChat } from './crisp-chat';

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
// Mirrors the desktop IconRail's OPERATIONAL_RAIL exactly (founder
// feedback 2026-05-25: mobile and desktop sidebars must match). Analytics
// is intentionally absent — the analytics body lives as a collapsible
// section on Home now; one fewer route, one fewer nav slot.
const OPERATIONAL_ITEMS: NavItem[] = [
  { to: 'dashboard', label: 'Home' },
  { to: 'queue', label: 'Queue' },
  { to: 'replies', label: 'Inbox' },
  { to: 'users', label: 'Users' },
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
  const { logout, founder, isAdmin } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const isFounderScopedRoute = FOUNDER_SCOPED_ROUTE_PREFIXES.some((prefix) =>
    location.pathname.startsWith(prefix),
  );
  const isMobile = useIsBelow('md');
  const { open: chatOpen, setOpen: setChatOpen } = useChatLauncher();
  const [projectName, setProjectName] = useState<string | null>(null);
  const [projectInitial, setProjectInitial] = useState<string>('?');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);

  const userName = founder?.name ?? founder?.email ?? null;
  const userInitials = founder ? deriveInitials(founder.name, founder.email) : '?';

  useEffect(() => {
    const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
    if (!projectId) {
      if (isFounderScopedRoute) return;
      void navigate('/projects', { replace: true });
      return;
    }

    setActiveProjectId(projectId);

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

  return (
    <div className="min-h-[100dvh] md:flex bg-cream">
      {/* Desktop primary nav — single-mode icon rail. UX feedback
          2026-05-21: the togglable labeled sidebar was creating
          friction without earning its keep, so the labeled variant is
          retired and the icon rail is now the only desktop nav. */}
      <IconRail
        projectInitial={projectInitial}
        isAdmin={isAdmin}
        userInitials={userInitials}
        userName={userName}
        onLogout={() => void handleLogout()}
      />

      {/* — Mobile shell — visible at <md, hidden at md+. The drawer hosts
            the same nav items as the icon rail so behaviour is consistent
            across breakpoints. */}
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
              <>
                <NavLink to="/admin/cogs" className={navClass} onClick={() => setDrawerOpen(false)}>
                  <span>Admin · COGS</span>
                </NavLink>
                <NavLink
                  to="/admin/users"
                  className={navClass}
                  onClick={() => setDrawerOpen(false)}
                >
                  <span>Admin · Users</span>
                </NavLink>
              </>
            )}

            {/* Profile section (founder feedback 2026-05-25): mobile
                drawer mirrors the desktop IconRail's bottom avatar +
                dropdown affordance with a dedicated profile row + a
                separate sign-out button. Previously the avatar was
                fused onto the logout button, which read as "click me
                to log out" rather than "this is who you're signed
                in as." */}
            <div className="mt-3 pt-3 border-t-[1.5px] border-line">
              <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft px-3 mb-2">
                Profile
              </div>
              <div className="flex items-center gap-3 px-3 py-2">
                <span
                  aria-hidden="true"
                  className="w-9 h-9 rounded-full border-[1.5px] border-charcoal bg-teal grid place-items-center font-serif text-cream font-bold text-[13px] flex-none"
                >
                  {userInitials}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium text-charcoal truncate">
                    {founder?.name ?? founder?.email ?? 'Account'}
                  </p>
                  {founder?.name && founder.email && (
                    <p className="text-[11px] font-mono text-charcoal-soft truncate">
                      {founder.email}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="mt-1 w-full text-left px-3 py-2 rounded-pill text-sm font-medium text-charcoal-soft hover:bg-cream-warm hover:text-charcoal transition-colors"
              >
                Sign out
              </button>
            </div>
          </div>
        </MobileDrawer>
      </div>

      {/* — Main content — at <md the MobileChatDock sits fixed at the
            bottom; at md+ the new GlobalChatDock does the same job. Pad
            the main column on both axes so the last row of page
            content is never occluded by the dock. */}
      <main
        className="flex-1 min-w-0 overflow-x-hidden"
        style={{
          paddingBottom: isMobile ? 'calc(56px + env(safe-area-inset-bottom))' : 72,
        }}
      >
        {activeProjectId && <MailingAddressBanner projectId={activeProjectId} />}
        <Outlet />
      </main>

      {/* Operational chat surfaces — scoped to the post-onboarding
          workspace (anything inside DashboardLayout). Onboarding and
          the project picker render via Protected directly, so they
          intentionally don't carry the chat dock. */}
      {isMobile ? (
        <>
          <MobileChatDock />
          <ChatSlideOver open={chatOpen} onOpenChange={setChatOpen} />
        </>
      ) : (
        <ExpandingChatDock />
      )}

      {/* — Global ⌘K palette — always mounted; opens itself on the
            keyboard shortcut and stays hidden otherwise. */}
      <CommandPalette />

      {/* — Crisp support chat — scoped to the authed dashboard so
            founders can reach us when stuck. No-ops when
            VITE_CRISP_WEBSITE_ID is unset; never mounted on the public
            demo. */}
      <CrispChat />
    </div>
  );
}
