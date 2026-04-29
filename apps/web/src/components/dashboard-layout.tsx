import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router';
import { useAuth } from '../lib/auth-context';
import { getProjects } from '../lib/auth-client';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

interface NavItem {
  to: string;
  label: string;
}

const NAV_ITEMS: NavItem[] = [
  { to: 'queue', label: 'Queue' },
  { to: 'users', label: 'Users' },
  { to: 'replies', label: 'Replies' },
  { to: 'analytics', label: 'Analytics' },
  { to: 'settings', label: 'Settings' },
];

export function DashboardLayout() {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [projectName, setProjectName] = useState<string | null>(null);

  useEffect(() => {
    const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
    if (!projectId) {
      void navigate('/projects', { replace: true });
      return;
    }

    // Resolve the project name by fetching the project list
    getProjects()
      .then((projects) => {
        const active = projects.find((p) => p.id === projectId);
        if (active) {
          setProjectName(active.name);
        } else {
          // Project not found — redirect to picker
          void navigate('/projects', { replace: true });
        }
      })
      .catch(() => {
        // Silently swallow — auth errors will be handled by Protected
      });
  }, [navigate]);

  async function handleLogout() {
    await logout();
    void navigate('/auth/login', { replace: true });
  }

  return (
    <div className="flex min-h-screen bg-gray-50">
      {/* Sidebar */}
      <aside className="w-56 flex-shrink-0 border-r border-gray-200 bg-white flex flex-col">
        {/* Project name + switcher */}
        <div className="px-4 py-4 border-b border-gray-100">
          <p className="text-xs font-medium text-gray-400 uppercase tracking-wider mb-1">Project</p>
          <p
            className="text-sm font-semibold text-gray-900 truncate"
            aria-label="Active project name"
          >
            {projectName ?? '…'}
          </p>
          <Link
            to="/projects"
            aria-label="Switch project"
            className="mt-1 inline-block text-xs text-blue-600 hover:underline"
          >
            Switch project
          </Link>
        </div>

        {/* Navigation */}
        <nav className="flex-1 px-2 py-4 space-y-0.5" aria-label="Dashboard navigation">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={`/projects/${item.to}`}
              aria-label={item.label}
              className={({ isActive }) =>
                `flex items-center px-3 py-2 rounded-md text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-gray-700 hover:bg-gray-100 hover:text-gray-900'
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        {/* Logout */}
        <div className="px-4 py-4 border-t border-gray-100">
          <button
            type="button"
            onClick={() => {
              void handleLogout();
            }}
            className="w-full text-left text-sm text-gray-500 hover:text-gray-900 transition-colors"
            aria-label="Logout"
          >
            Logout
          </button>
        </div>
      </aside>

      {/* Main content */}
      <main className="flex-1 overflow-auto">
        <Outlet />
      </main>
    </div>
  );
}
