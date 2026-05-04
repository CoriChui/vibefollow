import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import type { TrackedUser } from '@/lib/users-client';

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

// Mock chat-context so Users renders without ChatContextProvider
vi.mock('@/lib/chat-context', () => ({
  useChatContext: () => [{ kind: 'none' }, vi.fn()],
}));

// Mock users-client
vi.mock('@/lib/users-client', () => ({
  listTrackedUsers: vi.fn(),
}));

// Mock env
vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const usersClientMock = await import('@/lib/users-client');
const { Users } = await import('./users');

function makeUser(
  id: string,
  lifecycleStage: TrackedUser['lifecycleStage'] = 'activated',
  overrides: Partial<TrackedUser> = {},
): TrackedUser {
  return {
    id,
    projectId: 'proj-1',
    externalId: `ext-${id}`,
    email: `user-${id}@example.com`,
    name: `User ${id}`,
    lifecycleStage,
    metadata: {},
    unsubscribedAt: null,
    createdAt: '2025-01-01T09:00:00Z',
    updatedAt: '2025-01-01T09:00:00Z',
    ...overrides,
  };
}

function makeListResponse(users: TrackedUser[], total?: number) {
  return {
    data: users,
    meta: { pagination: { total: total ?? users.length, offset: 0, limit: 20 } },
  };
}

describe('Users route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');
  });

  afterEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  describe('list rows', () => {
    it('renders user rows with email and stage', async () => {
      const users = [makeUser('u1', 'activated'), makeUser('u2', 'at_risk')];
      vi.mocked(usersClientMock.listTrackedUsers).mockResolvedValue(makeListResponse(users));

      render(
        <MemoryRouter>
          <Users />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText('user-u1@example.com')).toBeInTheDocument();
        expect(screen.getByText('user-u2@example.com')).toBeInTheDocument();
      });
    });

    it('renders lifecycle stage badge for each user', async () => {
      const users = [makeUser('u1', 'churned')];
      vi.mocked(usersClientMock.listTrackedUsers).mockResolvedValue(makeListResponse(users));

      render(
        <MemoryRouter>
          <Users />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText('churned')).toBeInTheDocument();
      });
    });
  });

  describe('lifecycle stage filter', () => {
    it('renders filter chips for each lifecycle stage', async () => {
      vi.mocked(usersClientMock.listTrackedUsers).mockResolvedValue(makeListResponse([]));

      render(
        <MemoryRouter>
          <Users />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /signed up/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /at risk/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /churned/i })).toBeInTheDocument();
      });
    });

    it('clicking a stage chip sends lifecycleStage filter to the client', async () => {
      const user = userEvent.setup();
      vi.mocked(usersClientMock.listTrackedUsers).mockResolvedValue(makeListResponse([]));

      render(
        <MemoryRouter>
          <Users />
        </MemoryRouter>,
      );

      // Wait for initial load
      await waitFor(() => {
        expect(usersClientMock.listTrackedUsers).toHaveBeenCalledOnce();
      });

      // Click the "at risk" filter chip
      const chip = screen.getByRole('button', { name: /at risk/i });
      await user.click(chip);

      await waitFor(() => {
        expect(usersClientMock.listTrackedUsers).toHaveBeenCalledWith(
          'proj-1',
          expect.objectContaining({ lifecycleStage: 'at_risk' }),
        );
      });
    });

    it('clicking the same filter chip again clears the filter', async () => {
      const user = userEvent.setup();
      vi.mocked(usersClientMock.listTrackedUsers).mockResolvedValue(makeListResponse([]));

      render(
        <MemoryRouter>
          <Users />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(usersClientMock.listTrackedUsers).toHaveBeenCalledOnce();
      });

      const chip = screen.getByRole('button', { name: /at risk/i });
      await user.click(chip); // set filter

      await waitFor(() => {
        expect(usersClientMock.listTrackedUsers).toHaveBeenCalledWith(
          'proj-1',
          expect.objectContaining({ lifecycleStage: 'at_risk' }),
        );
      });

      await user.click(chip); // clear filter

      await waitFor(() => {
        const calls = vi.mocked(usersClientMock.listTrackedUsers).mock.calls;
        const lastCall = calls[calls.length - 1];
        // lifecycleStage should be undefined (filter cleared)
        expect(lastCall[1]?.lifecycleStage).toBeUndefined();
      });
    });
  });

  describe('empty state', () => {
    it('shows empty state when no users are returned', async () => {
      vi.mocked(usersClientMock.listTrackedUsers).mockResolvedValue(makeListResponse([]));

      render(
        <MemoryRouter>
          <Users />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText(/no users found/i)).toBeInTheDocument();
      });
    });

    it('shows error when no project is selected', async () => {
      _localStorageMock.clear();

      render(
        <MemoryRouter>
          <Users />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText(/no active project selected/i)).toBeInTheDocument();
      });
    });
  });
});
