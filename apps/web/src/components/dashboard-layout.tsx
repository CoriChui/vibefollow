import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router';
import { useAuth } from '../lib/auth-context';
import { getProjects } from '../lib/auth-client';
import { AtomMark } from './icons/atom-mark';
import { cn } from '../lib/utils';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

interface NavItem {
  to: string;
  label: string;
}

const NAV_ITEMS: NavItem[] = [
  { to: 'queue', label: 'Queue' },
  { to: 'replies', label: 'Replies' },
  { to: 'users', label: 'Users' },
  { to: 'analytics', label: 'Analytics' },
  { to: 'settings', label: 'Settings' },
];

export function DashboardLayout() {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [projectName, setProjectName] = useState<string | null>(null);
  const [projectInitial, setProjectInitial] = useState<string>('?');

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
    <div className="min-h-screen bg-cream">
      {/* Top nav */}
      <nav
        className="border-b-[1.5px] border-charcoal bg-cream relative z-10"
        aria-label="Main navigation"
      >
        <div className="mx-auto max-w-[1280px] px-8">
          <div className="flex items-center gap-12 py-4">
            {/* Logo */}
            <Link
              to="/"
              className="flex items-center gap-3 text-charcoal no-underline"
              aria-label="AI Revenue Manager home"
            >
              <AtomMark size={36} animated={false} />
              <div className="font-serif font-black text-xl leading-none">
                AI Revenue Manager
                <small className="block font-sans font-medium text-[10px] uppercase tracking-[0.18em] text-teal-deep mt-[3px]">
                  {projectName ?? '…'}
                </small>
              </div>
            </Link>

            {/* Workspace / project switcher pill */}
            <Link
              to="/projects"
              aria-label="Switch project"
              className="flex items-center gap-2 py-1.5 pl-1.5 pr-3 border-[1.5px] border-charcoal bg-cream-warm rounded-pill font-medium cursor-pointer no-underline text-charcoal hover:bg-cream-deep transition-colors"
            >
              <span
                className="w-[26px] h-[26px] rounded-full bg-orange text-cream grid place-items-center font-serif font-bold text-[13px] flex-none"
                aria-hidden="true"
              >
                {projectInitial}
              </span>
              <span className="text-[13px]" aria-label="Active project name">
                {projectName ?? '…'}
              </span>
              <span className="text-[10px] opacity-60" aria-hidden="true">
                ▾
              </span>
            </Link>

            {/* Nav links — push to the right */}
            <nav className="flex gap-2 ml-auto" aria-label="Dashboard navigation">
              {NAV_ITEMS.map((item) => (
                <NavLink
                  key={item.to}
                  to={`/projects/${item.to}`}
                  className={({ isActive }: { isActive: boolean }) =>
                    cn(
                      'border-[1.5px] rounded-pill px-4 py-2 text-sm font-medium no-underline transition-colors',
                      isActive
                        ? 'bg-charcoal text-cream border-charcoal'
                        : 'border-transparent text-charcoal-soft hover:bg-cream-warm',
                    )
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </nav>

            {/* User avatar + logout */}
            <button
              type="button"
              onClick={() => {
                void handleLogout();
              }}
              aria-label="Logout"
              className="w-9 h-9 rounded-full border-[1.5px] border-charcoal bg-teal grid place-items-center font-serif text-cream font-bold text-sm cursor-pointer hover:bg-teal-deep transition-colors"
              title="Logout"
            >
              SC
            </button>
          </div>
        </div>
      </nav>

      {/* Main content */}
      <main className="flex-1">
        <Outlet />
      </main>
    </div>
  );
}
