import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';

const mockRefresh = vi.fn();
let mockStatus = 'loading';

vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({
    status: mockStatus,
    refresh: mockRefresh,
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

import { GoogleCallback } from './google-callback';

describe('GoogleCallback page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockStatus = 'loading';
  });

  it('shows Loading… while status is loading', () => {
    mockStatus = 'loading';
    mockRefresh.mockReturnValue(new Promise(() => {})); // never resolves

    render(
      <MemoryRouter>
        <GoogleCallback />
      </MemoryRouter>,
    );

    expect(screen.getByText('Loading…')).toBeInTheDocument();
  });

  it('navigates to /projects when status becomes authed', async () => {
    mockStatus = 'authed';
    mockRefresh.mockResolvedValueOnce(undefined);
    mockNavigate.mockResolvedValueOnce(undefined);

    render(
      <MemoryRouter initialEntries={['/auth/google/callback']}>
        <Routes>
          <Route path="/auth/google/callback" element={<GoogleCallback />} />
          <Route path="/projects" element={<div>Projects</div>} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/projects');
    });
  });

  it('navigates to /auth/login?error=google when status is guest', async () => {
    mockStatus = 'guest';
    mockRefresh.mockResolvedValueOnce(undefined);
    mockNavigate.mockResolvedValueOnce(undefined);

    render(
      <MemoryRouter initialEntries={['/auth/google/callback']}>
        <Routes>
          <Route path="/auth/google/callback" element={<GoogleCallback />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/auth/login?error=google');
    });
  });
});
