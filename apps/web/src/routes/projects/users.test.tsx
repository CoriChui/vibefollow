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

// Mock audiences API
vi.mock('@/lib/api/audiences', () => ({
  listAudiences: vi.fn(),
  saveAudience: vi.fn(),
  deleteAudience: vi.fn(),
}));

// Mock env
vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const usersClientMock = await import('@/lib/users-client');
const audiencesMock = await import('@/lib/api/audiences');
const { Users } = await import('./users');

import type { Audience } from '@/lib/api/audiences';

function makeAudience(id: string, name: string, count: number): Audience {
  return {
    id,
    projectId: 'proj-1',
    name,
    predicateJson: {},
    cachedCount: count,
    cachedAt: '2025-01-01T00:00:00Z',
    createdAt: '2025-01-01T00:00:00Z',
    updatedAt: '2025-01-01T00:00:00Z',
  };
}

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
    // Default: no audiences
    vi.mocked(audiencesMock.listAudiences).mockResolvedValue([]);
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

  describe('audience chip strip', () => {
    it('shows empty state copy when no audiences exist', async () => {
      vi.mocked(usersClientMock.listTrackedUsers).mockResolvedValue(makeListResponse([]));
      vi.mocked(audiencesMock.listAudiences).mockResolvedValue([]);

      render(
        <MemoryRouter>
          <Users />
        </MemoryRouter>,
      );

      // jsdom's matchMedia mock resolves useIsBelow('md') → true, so the
      // mobile empty-state copy renders. The desktop copy is asserted via
      // the M3 spec for the chip strip's md+ variant in the route doc.
      await waitFor(() => {
        expect(screen.getByText(/tap create to save your first audience/i)).toBeInTheDocument();
      });
    });

    it('renders cards for each audience with cachedCount at <md', async () => {
      vi.mocked(usersClientMock.listTrackedUsers).mockResolvedValue(makeListResponse([]));
      vi.mocked(audiencesMock.listAudiences).mockResolvedValue([
        makeAudience('aud-1', 'Power users', 77),
        makeAudience('aud-2', 'Trial users', 34),
      ]);

      render(
        <MemoryRouter>
          <Users />
        </MemoryRouter>,
      );

      // The mobile variant (DataCard list) renders at <md since the
      // jsdom matchMedia mock answers `matches:false` for every query →
      // useIsBelow('md') resolves to true.
      await waitFor(() => {
        expect(screen.getByText('Power users')).toBeInTheDocument();
        expect(screen.getByText(/77 members/)).toBeInTheDocument();
        expect(screen.getByText('Trial users')).toBeInTheDocument();
        expect(screen.getByText(/34 members/)).toBeInTheDocument();
      });
    });

    it('clicking an audience chip sends audienceId filter to the users client', async () => {
      const user = userEvent.setup();
      vi.mocked(usersClientMock.listTrackedUsers).mockResolvedValue(makeListResponse([]));
      vi.mocked(audiencesMock.listAudiences).mockResolvedValue([
        makeAudience('aud-99', 'VIP segment', 12),
      ]);

      render(
        <MemoryRouter>
          <Users />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText('VIP segment')).toBeInTheDocument();
      });

      await user.click(screen.getByText('VIP segment'));

      await waitFor(() => {
        expect(usersClientMock.listTrackedUsers).toHaveBeenCalledWith(
          'proj-1',
          expect.objectContaining({ audienceId: 'aud-99' }),
        );
      });
    });

    it('clicking the same audience chip again clears the audienceId filter', async () => {
      const user = userEvent.setup();
      vi.mocked(usersClientMock.listTrackedUsers).mockResolvedValue(makeListResponse([]));
      vi.mocked(audiencesMock.listAudiences).mockResolvedValue([
        makeAudience('aud-5', 'Beta testers', 8),
      ]);

      render(
        <MemoryRouter>
          <Users />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText('Beta testers')).toBeInTheDocument();
      });

      // The DataCard at <md is itself the interactive element — clicking
      // anywhere on the card (the name, the count, the meta) opens the
      // filter. Re-query for the same card on each click so the second
      // selection sees the "selected" variant.
      const card = screen.getByRole('button', {
        name: /filter users by audience beta testers/i,
      });
      await user.click(card); // set filter

      await waitFor(() => {
        const calls = vi.mocked(usersClientMock.listTrackedUsers).mock.calls;
        const lastCall = calls[calls.length - 1];
        expect(lastCall[1]?.audienceId).toBe('aud-5');
      });

      const cardSelected = screen.getByRole('button', {
        name: /clear filter for audience beta testers/i,
      });
      await user.click(cardSelected); // clear filter

      await waitFor(() => {
        const calls = vi.mocked(usersClientMock.listTrackedUsers).mock.calls;
        const lastCall = calls[calls.length - 1];
        expect(lastCall[1]?.audienceId).toBeUndefined();
      });
    });
  });

  describe('create audience sheet (mobile)', () => {
    it('opens the full-screen Sheet wizard from the Create button', async () => {
      const user = userEvent.setup();
      vi.mocked(usersClientMock.listTrackedUsers).mockResolvedValue(makeListResponse([]));
      vi.mocked(audiencesMock.listAudiences).mockResolvedValue([]);

      render(
        <MemoryRouter>
          <Users />
        </MemoryRouter>,
      );

      // Wait for the audience strip to render its mobile empty state.
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /create audience/i })).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: /create audience/i }));

      // Sheet renders with the wizard form.
      await waitFor(() => {
        expect(screen.getByLabelText(/audience name/i)).toBeInTheDocument();
      });
    });

    it('renders each tracked user as a DataCard at <md (M2)', async () => {
      // M2 §5.4: at <md the user table collapses to a vertical card list.
      // Each card carries an aria-label "Open profile for <email>" so the
      // whole-card tap opens the existing UserProfileDrawer. The desktop
      // grid table is suppressed in this mode — there is no header row
      // with "Email / ID" / "Name" / "Stage" / "Created" labels.
      vi.mocked(usersClientMock.listTrackedUsers).mockResolvedValue(
        makeListResponse([
          makeUser('u1', 'activated', { email: 'jane@example.com', name: 'Jane' }),
          makeUser('u2', 'at_risk', { email: 'bob@example.com', name: 'Bob' }),
        ]),
      );
      vi.mocked(audiencesMock.listAudiences).mockResolvedValue([]);

      render(
        <MemoryRouter>
          <Users />
        </MemoryRouter>,
      );

      // Both cards reachable by their open-profile aria-label.
      expect(
        await screen.findByRole('button', { name: /open profile for jane@example.com/i }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: /open profile for bob@example.com/i }),
      ).toBeInTheDocument();

      // Desktop column headers are NOT in the mobile DOM tree — the table
      // branch is conditionally rendered, not just CSS-hidden.
      expect(screen.queryByText(/^Email \/ ID$/)).not.toBeInTheDocument();
    });

    it('saves a new audience and shows it in the list', async () => {
      const user = userEvent.setup();
      vi.mocked(usersClientMock.listTrackedUsers).mockResolvedValue(makeListResponse([]));
      vi.mocked(audiencesMock.listAudiences).mockResolvedValue([]);
      vi.mocked(audiencesMock.saveAudience).mockResolvedValue({
        id: 'aud-new',
        projectId: 'proj-1',
        name: 'High-intent trial',
        predicateJson: { lifecycleStage: 'trial' },
        cachedCount: null,
        cachedAt: null,
        createdAt: '2025-01-01T00:00:00Z',
        updatedAt: '2025-01-01T00:00:00Z',
      });

      render(
        <MemoryRouter>
          <Users />
        </MemoryRouter>,
      );

      await user.click(await screen.findByRole('button', { name: /create audience/i }));

      const nameInput = await screen.findByLabelText(/audience name/i);
      await user.type(nameInput, 'High-intent trial');

      await user.click(screen.getByRole('button', { name: /save audience/i }));

      await waitFor(() => {
        expect(audiencesMock.saveAudience).toHaveBeenCalledWith(
          'proj-1',
          expect.objectContaining({ name: 'High-intent trial' }),
        );
      });

      // Newly saved audience appears in the card list.
      await waitFor(() => {
        expect(screen.getByText('High-intent trial')).toBeInTheDocument();
      });
    });
  });
});
