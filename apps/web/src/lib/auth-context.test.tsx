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
});
