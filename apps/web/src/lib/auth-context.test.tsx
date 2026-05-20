import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { AuthProvider, useAuth } from './auth-context';

// Mock auth-client
vi.mock('./auth-client', () => ({
  me: vi.fn(),
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
  loginWithGoogle: vi.fn(),
  getProjects: vi.fn(),
  createProject: vi.fn(),
  setChatFirstUiMode: vi.fn(),
}));

const authClientMock = await import('./auth-client');

function TestConsumer() {
  const { founder, status } = useAuth();
  return (
    <div>
      <span data-testid="status">{status}</span>
      <span data-testid="email">{founder?.email ?? 'none'}</span>
    </div>
  );
}

function LogoutConsumer() {
  const { status, logout } = useAuth();
  return (
    <div>
      <span data-testid="status">{status}</span>
      <button
        type="button"
        onClick={() => {
          void logout();
        }}
      >
        Logout
      </button>
    </div>
  );
}

describe('AuthProvider', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('transitions loading → authed when me() returns a founder', async () => {
    vi.mocked(authClientMock.me).mockResolvedValueOnce({
      founder: {
        id: '1',
        email: 'a@b.com',
        name: 'Alice',
        plan: 'trial',
        status: 'active',
        chatFirstUiMode: true,
      },
      isAdmin: false,
      concierge: [],
    });

    render(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>,
    );

    // Initially loading
    expect(screen.getByTestId('status').textContent).toBe('loading');

    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('authed');
    });
    expect(screen.getByTestId('email').textContent).toBe('a@b.com');
  });

  it('transitions loading → guest when me() returns null', async () => {
    vi.mocked(authClientMock.me).mockResolvedValueOnce(null);

    render(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('guest');
    });
    expect(screen.getByTestId('email').textContent).toBe('none');
  });

  it('logout sets status back to guest', async () => {
    vi.mocked(authClientMock.me).mockResolvedValueOnce({
      founder: {
        id: '1',
        email: 'a@b.com',
        name: null,
        status: 'active',
        plan: 'trial',
        chatFirstUiMode: true,
      },
      isAdmin: false,
      concierge: [],
    });
    vi.mocked(authClientMock.logout).mockReturnValueOnce(undefined);

    const { getByRole } = render(
      <AuthProvider>
        <LogoutConsumer />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('authed');
    });

    getByRole('button', { name: 'Logout' }).click();

    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('guest');
    });
  });

  describe('setChatFirstUiMode', () => {
    function UiModeConsumer() {
      const { founder, setChatFirstUiMode } = useAuth();
      return (
        <div>
          <span data-testid="mode">{String(founder?.chatFirstUiMode ?? 'none')}</span>
          <button
            type="button"
            onClick={() => {
              // Swallow rejection in the test — the auth-context handles
              // the revert internally; production callers should await this.
              setChatFirstUiMode(false).catch(() => undefined);
            }}
          >
            Flip
          </button>
        </div>
      );
    }

    it('optimistically updates founder.chatFirstUiMode then persists', async () => {
      vi.mocked(authClientMock.me).mockResolvedValueOnce({
        founder: {
          id: '1',
          email: 'a@b.com',
          name: null,
          status: 'active',
          plan: 'trial',
          chatFirstUiMode: true,
        },
        isAdmin: false,
        concierge: [],
      });
      vi.mocked(authClientMock.setChatFirstUiMode).mockResolvedValueOnce({
        id: '1',
        email: 'a@b.com',
        name: null,
        status: 'active',
        plan: 'trial',
        chatFirstUiMode: false,
      });

      const { getByRole } = render(
        <AuthProvider>
          <UiModeConsumer />
        </AuthProvider>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('mode').textContent).toBe('true');
      });

      getByRole('button', { name: 'Flip' }).click();

      await waitFor(() => {
        expect(screen.getByTestId('mode').textContent).toBe('false');
      });
      expect(authClientMock.setChatFirstUiMode).toHaveBeenCalledWith(false);
    });

    it('reverts the optimistic update when the API call fails', async () => {
      vi.mocked(authClientMock.me).mockResolvedValueOnce({
        founder: {
          id: '1',
          email: 'a@b.com',
          name: null,
          status: 'active',
          plan: 'trial',
          chatFirstUiMode: true,
        },
        isAdmin: false,
        concierge: [],
      });
      vi.mocked(authClientMock.setChatFirstUiMode).mockRejectedValueOnce(new Error('boom'));

      const { getByRole } = render(
        <AuthProvider>
          <UiModeConsumer />
        </AuthProvider>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('mode').textContent).toBe('true');
      });

      getByRole('button', { name: 'Flip' }).click();

      // After failure, mode should return to the original value (true).
      await waitFor(() => {
        expect(screen.getByTestId('mode').textContent).toBe('true');
      });
    });
  });
});
