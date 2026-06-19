import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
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

// MailingAddressBanner calls useSettings (TanStack Query). Stub it out so
// the layout tests don't need a QueryClientProvider wrapper.
vi.mock('./mailing-address-banner', () => ({
  MailingAddressBanner: () => null,
}));

const authClientMock = await import('../lib/auth-client');
const { DashboardLayout } = await import('./dashboard-layout');
const { ChatLauncherProvider } = await import('../lib/chat-launcher');
const { ChatContextProvider } = await import('../lib/chat-context');

function renderLayout(initialPath = '/projects/dashboard') {
  return render(
    <ChatContextProvider>
      <ChatLauncherProvider>
        <MemoryRouter initialEntries={[initialPath]}>
          <Routes>
            {/* Simulate the project picker outside dashboard */}
            <Route path="/projects" element={<div>Project Picker</div>} />
            <Route path="/projects/*" element={<DashboardLayout />}>
              <Route path="dashboard" element={<div>Dashboard content</div>} />
              <Route path="queue" element={<div>Queue content</div>} />
              <Route path="users" element={<div>Users content</div>} />
              <Route path="replies" element={<div>Replies content</div>} />
              <Route path="sequences" element={<div>Sequences content</div>} />
              <Route path="analytics" element={<div>Analytics content</div>} />
              <Route path="settings" element={<div>Settings content</div>} />
            </Route>
            <Route path="/auth/login" element={<div>Login page</div>} />
          </Routes>
        </MemoryRouter>
      </ChatLauncherProvider>
    </ChatContextProvider>,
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

  // Post-2026-05-21 — the labeled comfort-mode sidebar was retired. The
  // detailed structural assertions that used to live here (operational
  // nav order, wordmark in the desktop sidebar, project name pill) are
  // now exercised in icon-rail.test.tsx for the desktop surface and
  // mobile-drawer.test.tsx for the mobile surface. DashboardLayout's
  // remaining responsibility is composition: it mounts the icon rail
  // plus the outlet plus the chat dock + palette, and redirects to the
  // project picker when no active project is set.

  describe('icon rail integration', () => {
    it('mounts the icon rail with the project switcher', async () => {
      renderLayout('/projects/queue');

      await waitFor(() => {
        const switcher = screen.getByLabelText('Switch project');
        expect(switcher).toBeInTheDocument();
        expect(switcher.getAttribute('href')).toBe('/projects');
      });
    });

    it('the icon rail surfaces the founder-avatar Account menu trigger', async () => {
      renderLayout('/projects/queue');

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Account menu' })).toBeInTheDocument();
      });
    });

    it('redirects to /projects when no active project is set', async () => {
      _localStorageMock.clear();

      renderLayout('/projects/queue');

      await waitFor(() => {
        expect(screen.getByText('Project Picker')).toBeInTheDocument();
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
