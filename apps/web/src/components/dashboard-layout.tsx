import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router';
import { useAuth } from '../lib/auth-context';
import { getProjects } from '../lib/auth-client';
import { useChatLauncher } from '../lib/chat-launcher';
import { AtomMark } from './icons/atom-mark';
import { cn } from '../lib/utils';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

interface NavItem {
  to: string;
  label: string;
  count?: number;
}

// Sidebar surfaces only OPERATIONAL pages — things the founder acts on or
// watches daily. Sequences are now auto-attached to every rule with sensible
// default cadences (see `default-cadences.ts`), so the founder doesn't need
// a top-level sequence-management surface in the autonomous flow. Cadence
// editing lives inline on Settings → Targeting; the `/projects/sequences`
// route stays reachable from there as an inspection view.
//
// Analytics has likewise been folded into Queue via `<BenchmarksStrip />` —
// the founder sees performance numbers + the draft list on the same page.
// The dedicated `/projects/analytics` route is kept as a deeper drill-down
// but is no longer surfaced in primary nav.
const OPERATIONAL_ITEMS: NavItem[] = [
  { to: 'queue', label: 'Queue' },
  { to: 'replies', label: 'Replies' },
  { to: 'users', label: 'Users' },
];

function deriveInitials(name: string | null, email: string): string {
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

export function DashboardLayout() {
  const { logout, founder } = useAuth();
  const navigate = useNavigate();
  const { openChat } = useChatLauncher();
  const [projectName, setProjectName] = useState<string | null>(null);
  const [projectInitial, setProjectInitial] = useState<string>('?');

  const userName = founder?.name ?? founder?.email ?? null;
  const userInitials = founder ? deriveInitials(founder.name, founder.email) : '?';

  useEffect(() => {
    const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
    if (!projectId) {
      void navigate('/projects', { replace: true });
      return;
    }

    getProjects()
      .then((projects) => {
        const active = projects.find((p) => p.id === projectId);
        if (active) {
          setProjectName(active.name);
          setProjectInitial(active.name.charAt(0).toUpperCase());
        } else {
          void navigate('/projects', { replace: true });
        }
      })
      .catch(() => {
        // Silently swallow — auth errors handled by Protected
      });
  }, [navigate]);

  async function handleLogout() {
    await logout();
    void navigate('/auth/login', { replace: true });
  }

  return (
    <div className="min-h-screen flex bg-cream">
      {/* Left sidebar — viewport-pinned so the bottom Account zone is always visible. */}
      <aside className="w-[240px] flex-none border-r-[1.5px] border-charcoal bg-cream h-screen sticky top-0 flex flex-col">
        {/* — Top zone: workspace context — */}
        <div className="px-5 pt-6 pb-5 border-b-[1.5px] border-charcoal">
          <Link to="/" className="flex items-center gap-2 no-underline text-charcoal">
            <AtomMark size={28} animated={false} />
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

        {/* — Ask AI pill: discoverability for the ⌘K chat slide-over — */}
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
            <NavLink
              key={item.to}
              to={`/projects/${item.to}`}
              className={({ isActive }: { isActive: boolean }) =>
                cn(
                  'relative flex items-center justify-between px-3 py-2 rounded-pill text-sm font-medium no-underline transition-colors',
                  isActive
                    ? 'bg-charcoal text-cream'
                    : 'text-charcoal-soft hover:bg-cream-warm hover:text-charcoal',
                )
              }
            >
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

          <NavLink
            to="/projects/settings"
            className={({ isActive }: { isActive: boolean }) =>
              cn(
                'flex items-center gap-2 px-3 py-2 rounded-pill text-sm font-medium no-underline transition-colors',
                isActive
                  ? 'bg-charcoal text-cream'
                  : 'text-charcoal-soft hover:bg-cream-warm hover:text-charcoal',
              )
            }
          >
            Settings
          </NavLink>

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

      {/* — Main content — */}
      <main className="flex-1 min-w-0">
        <Outlet />
      </main>
    </div>
  );
}
