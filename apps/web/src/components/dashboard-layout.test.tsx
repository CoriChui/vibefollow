import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router';

// ── localStorage shim ─────────────────────────────────────────────────────────
const _localStorageStore: Record<string, string> = {};
const _localStorageMock = {
  getItem: (key: string): string | null => _localStorageStore[key] ?? null,
  setItem: (key: string, value: string): void => {
    _localStorageStore[key] = value;
  },
  removeItem: (key: string): void => {
    delete _localStorageStore[key];
  },
  clear: (): void => {
    for (const k of Object.keys(_localStorageStore)) {
      delete _localStorageStore[k];
    }
  },
};
Object.defineProperty(globalThis, 'localStorage', {
  value: _localStorageMock,
  writable: true,
  configurable: true,
});
// ─────────────────────────────────────────────────────────────────────────────

// Mock auth-client
vi.mock('../lib/auth-client', () => ({
  getProjects: vi.fn(),
}));

// Mock auth-context
const mockLogout = vi.fn();
vi.mock('../lib/auth-context', () => ({
  useAuth: () => ({
    founder: { id: 'founder-1', email: 'test@example.com', name: 'Sam Cooke', status: 'active' },
    status: 'authed' as const,
    login: vi.fn(),
    register: vi.fn(),
    logout: mockLogout,
    refresh: vi.fn(),
    error: null,
  }),
}));

vi.mock('../lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const authClientMock = await import('../lib/auth-client');
const { DashboardLayout } = await import('./dashboard-layout');
const { ChatLauncherProvider } = await import('../lib/chat-launcher');

function renderLayout(initialPath = '/projects/queue') {
  return render(
    <ChatLauncherProvider>
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          {/* Simulate the project picker outside dashboard */}
          <Route path="/projects" element={<div>Project Picker</div>} />
          <Route path="/projects/*" element={<DashboardLayout />}>
            <Route path="queue" element={<div>Queue content</div>} />
            <Route path="users" element={<div>Users content</div>} />
            <Route path="replies" element={<div>Replies content</div>} />
            <Route path="analytics" element={<div>Analytics content</div>} />
            <Route path="settings" element={<div>Settings content</div>} />
          </Route>
          <Route path="/auth/login" element={<div>Login page</div>} />
        </Routes>
      </MemoryRouter>
    </ChatLauncherProvider>,
  );
}

describe('DashboardLayout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');
    vi.mocked(authClientMock.getProjects).mockResolvedValue([
      {
        id: 'proj-1',
        name: 'My Test Project',
        timezone: 'UTC',
        status: 'active',
        founderId: 'founder-1',
        createdAt: '2025-01-01T00:00:00Z',
        updatedAt: '2025-01-01T00:00:00Z',
      },
    ]);
  });

  afterEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  describe('logo and wordmark', () => {
    it('renders the AI Revenue Manager wordmark', async () => {
      renderLayout('/projects/queue');

      await waitFor(() => {
        expect(screen.getByText('AI Revenue Manager')).toBeInTheDocument();
      });
    });
  });

  describe('sidebar structure', () => {
    it('renders a Dashboard navigation nav with 3 operational links', async () => {
      renderLayout('/projects/queue');

      await waitFor(() => {
        const nav = screen.getByRole('navigation', { name: 'Dashboard navigation' });
        expect(nav).toBeInTheDocument();

        // The 3 operational links must be inside this nav. Sequences +
        // Analytics intentionally NOT here — cadences are autonomous-by-
        // default (edited inline in Settings → Targeting), and analytics
        // is now embedded in the Queue page via BenchmarksStrip.
        expect(nav).toHaveTextContent('Queue');
        expect(nav).toHaveTextContent('Replies');
        expect(nav).toHaveTextContent('Users');
      });
    });

    it('Settings link exists outside the Dashboard navigation nav', async () => {
      renderLayout('/projects/queue');

      await waitFor(() => {
        const nav = screen.getByRole('navigation', { name: 'Dashboard navigation' });
        const settingsLink = screen.getByRole('link', { name: 'Settings' });
        expect(settingsLink).toBeInTheDocument();
        expect(nav).not.toContainElement(settingsLink);
      });
    });

    it('renders 3 operational nav links: Queue, Replies, Users', async () => {
      renderLayout('/projects/queue');

      await waitFor(() => {
        expect(screen.getByRole('link', { name: 'Queue' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Replies' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Users' })).toBeInTheDocument();
        // Sequences + Analytics intentionally absent — cadences are
        // auto-managed (edited inline on Settings → Targeting), and
        // analytics is folded into Queue via BenchmarksStrip.
        expect(screen.queryByRole('link', { name: 'Sequences' })).not.toBeInTheDocument();
        expect(screen.queryByRole('link', { name: 'Analytics' })).not.toBeInTheDocument();
      });
    });

    it('Settings link is rendered separately from the operational nav', async () => {
      renderLayout('/projects/settings');

      await waitFor(() => {
        expect(screen.getByRole('link', { name: 'Settings' })).toBeInTheDocument();
      });
    });
  });

  describe('project switcher', () => {
    it('resolves and displays the active project name', async () => {
      renderLayout('/projects/queue');

      await waitFor(() => {
        expect(screen.getByLabelText('Active project name')).toHaveTextContent('My Test Project');
      });
    });

    it('renders a switch-project button that links to /projects', async () => {
      renderLayout('/projects/queue');

      await waitFor(() => {
        const switchLink = screen.getByRole('link', { name: 'Switch project' });
        expect(switchLink).toBeInTheDocument();
        expect(switchLink.getAttribute('href')).toBe('/projects');
      });
    });

    it('redirects to /projects when no active project is set', async () => {
      _localStorageMock.clear(); // Remove projectId

      renderLayout('/projects/queue');

      await waitFor(() => {
        expect(screen.getByText('Project Picker')).toBeInTheDocument();
      });
    });
  });

  describe('user avatar and logout dropdown', () => {
    it('renders the Account menu button', async () => {
      renderLayout('/projects/queue');

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Account menu' })).toBeInTheDocument();
      });
    });

    it('opens a dropdown with a Logout item when Account menu button is clicked', async () => {
      const user = userEvent.setup();
      mockLogout.mockResolvedValue(undefined);

      renderLayout('/projects/queue');

      const accountBtn = await screen.findByRole('button', { name: 'Account menu' });
      await user.click(accountBtn);

      await waitFor(() => {
        expect(screen.getByRole('menuitem', { name: 'Logout' })).toBeInTheDocument();
      });
    });

    it('calls logout when Logout menu item is clicked', async () => {
      const user = userEvent.setup();
      mockLogout.mockResolvedValue(undefined);

      renderLayout('/projects/queue');

      const accountBtn = await screen.findByRole('button', { name: 'Account menu' });
      await user.click(accountBtn);

      const logoutItem = await screen.findByRole('menuitem', { name: 'Logout' });
      await user.click(logoutItem);

      await waitFor(() => {
        expect(mockLogout).toHaveBeenCalledOnce();
      });
    });
  });

  describe('outlet', () => {
    it('renders child route content in the outlet', async () => {
      renderLayout('/projects/queue');

      await waitFor(() => {
        expect(screen.getByText('Queue content')).toBeInTheDocument();
      });
    });
  });
});
