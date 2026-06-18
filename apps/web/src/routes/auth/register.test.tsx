import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';

const mockRegister = vi.fn();
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({
    register: mockRegister,
    status: 'guest',
    founder: null,
    error: null,
  }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const mockNavigate = vi.fn();
vi.mock('react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router')>();
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock('../../lib/auth-client', () => ({
  loginWithGoogle: vi.fn(),
  register: vi.fn(),
  login: vi.fn(),
  me: vi.fn(),
  logout: vi.fn(),
}));

import { Register } from './register';
import * as authClientMock from '../../lib/auth-client';

function renderRegister(path = '/auth/register') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/auth/register" element={<Register />} />
        <Route path="/auth/login" element={<div>Login</div>} />
        <Route path="/projects" element={<div>Projects</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('Register page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders email, password, and name inputs', () => {
    renderRegister();
    expect(screen.getByLabelText(/email/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/password/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/name/i)).toBeInTheDocument();
  });

  it('submits and navigates to /projects on success', async () => {
    const user = userEvent.setup();
    mockRegister.mockResolvedValueOnce(undefined);
    mockNavigate.mockResolvedValueOnce(undefined);

    renderRegister();

    await user.type(screen.getByLabelText(/email/i), 'a@b.com');
    await user.type(screen.getByLabelText(/password/i), 'password123');
    await user.click(screen.getByRole('button', { name: /create account/i }));

    await waitFor(() => {
      expect(mockRegister).toHaveBeenCalledWith({
        email: 'a@b.com',
        password: 'password123',
        name: undefined,
      });
    });
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/projects');
    });
  });

  it('renders inline error when register fails', async () => {
    const user = userEvent.setup();
    mockRegister.mockRejectedValueOnce(new Error('Email already in use'));

    renderRegister();

    await user.type(screen.getByLabelText(/email/i), 'a@b.com');
    await user.type(screen.getByLabelText(/password/i), 'pass');
    await user.click(screen.getByRole('button', { name: /create account/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Email already in use');
    });
  });

  it('has link to login page', () => {
    renderRegister();
    expect(screen.getByRole('link', { name: /sign in/i })).toHaveAttribute('href', '/auth/login');
  });

  it('renders "Continue with Google" button', () => {
    renderRegister();
    expect(screen.getByRole('button', { name: /continue with google/i })).toBeInTheDocument();
  });

  it('calls authClient.loginWithGoogle when the Google button is clicked', async () => {
    const user = userEvent.setup();
    renderRegister();
    await user.click(screen.getByRole('button', { name: /continue with google/i }));
    expect(vi.mocked(authClientMock.loginWithGoogle)).toHaveBeenCalledOnce();
  });

  it('shows the Vibefollow brand, not the internal codename', () => {
    renderRegister();
    expect(screen.getByText('Vibefollow')).toBeInTheDocument();
    expect(screen.queryByText(/AI Revenue Manager/i)).not.toBeInTheDocument();
  });

  it('prefills email and name from query params', () => {
    renderRegister('/auth/register?email=jane%40acme.io&name=Jane');
    expect(screen.getByLabelText(/email/i)).toHaveValue('jane@acme.io');
    expect(screen.getByLabelText(/name/i)).toHaveValue('Jane');
  });
});
