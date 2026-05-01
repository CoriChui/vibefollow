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
    founder: null,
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

function renderLayout(initialPath = '/projects/queue') {
  return render(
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
    </MemoryRouter>,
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

  describe('nav links', () => {
    it('renders navigation links for Queue, Replies, Users, Analytics, Settings', async () => {
      renderLayout('/projects/queue');

      await waitFor(() => {
        expect(screen.getByRole('link', { name: 'Queue' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Replies' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Users' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Analytics' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Settings' })).toBeInTheDocument();
      });
    });

    it('Queue link is rendered in the nav', async () => {
      renderLayout('/projects/queue');

      await waitFor(() => {
        const queueLink = screen.getByRole('link', { name: 'Queue' });
        expect(queueLink).toBeInTheDocument();
      });
    });

    it('Users link is rendered in the nav', async () => {
      renderLayout('/projects/users');

      await waitFor(() => {
        const usersLink = screen.getByRole('link', { name: 'Users' });
        expect(usersLink).toBeInTheDocument();
      });
    });
  });

  describe('project name and switcher', () => {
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

  describe('logout', () => {
    it('calls logout when Logout button is clicked', async () => {
      const user = userEvent.setup();
      mockLogout.mockResolvedValue(undefined);

      renderLayout('/projects/queue');

      const logoutBtn = screen.getByRole('button', { name: 'Logout' });
      await user.click(logoutBtn);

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
