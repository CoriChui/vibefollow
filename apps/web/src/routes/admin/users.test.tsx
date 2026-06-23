import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import type { AdminUserRow, AdminUsersListResponse } from '@/lib/admin-users-client';

// ── mocks ──────────────────────────────────────────────────────────────────
const navigateMock = vi.fn();
vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router');
  return { ...actual, useNavigate: () => navigateMock };
});

vi.mock('@/lib/admin-users-client', () => ({
  listAdminUsers: vi.fn(),
}));

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const clientMock = await import('@/lib/admin-users-client');
const { AdminUsers } = await import('./users');

function makeRow(overrides: Partial<AdminUserRow> = {}): AdminUserRow {
  return {
    id: 'user-1',
    email: 'founder@example.com',
    name: 'Ada Founder',
    plan: 'startup',
    createdAt: '2026-01-01T09:00:00Z',
    lastLoginAt: '2026-01-02T09:00:00Z',
    authMethod: 'google',
    status: 'active',
    projectCount: 2,
    totalEvents: 100,
    totalDrafts: 40,
    totalSent: 25,
    viaDemo: false,
    ...overrides,
  };
}

function makeListResponse(
  rows: AdminUserRow[],
  total = rows.length,
  offset = 0,
): AdminUsersListResponse {
  return { data: rows, meta: { pagination: { total, offset, limit: 25 } } };
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/admin/users']}>
      <AdminUsers />
    </MemoryRouter>,
  );
}

describe('AdminUsers route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('renders a row per founder with email, plan badge, and rollups', async () => {
    vi.mocked(clientMock.listAdminUsers).mockResolvedValue(
      makeListResponse([
        makeRow(),
        makeRow({ id: 'user-2', email: 'two@example.com', name: null, viaDemo: true }),
      ]),
    );

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('founder@example.com')).toBeInTheDocument();
    });
    expect(screen.getByText('two@example.com')).toBeInTheDocument();
    expect(screen.getByText('Ada Founder')).toBeInTheDocument();
    // plan badge (both rows are 'startup')
    expect(screen.getAllByText('startup')).toHaveLength(2);
    // origin column reflects viaDemo
    expect(screen.getByText('Organic')).toBeInTheDocument();
    expect(screen.getByText('Demo')).toBeInTheDocument();
  });

  it('shows the empty state when there are no founders', async () => {
    vi.mocked(clientMock.listAdminUsers).mockResolvedValue(makeListResponse([], 0));

    renderPage();

    await waitFor(() => {
      expect(screen.getByText(/no founders yet/i)).toBeInTheDocument();
    });
  });

  it('shows an error banner when the request fails', async () => {
    vi.mocked(clientMock.listAdminUsers).mockRejectedValue(new Error('Admin access required'));

    renderPage();

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Admin access required');
    });
  });

  it('renders the pagination footer label', async () => {
    vi.mocked(clientMock.listAdminUsers).mockResolvedValue(makeListResponse([makeRow()], 60, 0));

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Showing 1–1 of 60')).toBeInTheDocument();
    });
  });

  it('Next advances the offset by the page size and refetches', async () => {
    vi.mocked(clientMock.listAdminUsers)
      .mockResolvedValueOnce(makeListResponse([makeRow()], 60, 0))
      .mockResolvedValueOnce(makeListResponse([makeRow({ id: 'user-page2' })], 60, 25));

    renderPage();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /next/i })).toBeEnabled();
    });

    fireEvent.click(screen.getByRole('button', { name: /next/i }));

    await waitFor(() => {
      expect(vi.mocked(clientMock.listAdminUsers)).toHaveBeenLastCalledWith({
        offset: 25,
        limit: 25,
        search: '',
      });
    });
  });

  it('disables Prev on the first page and Next on the last page', async () => {
    vi.mocked(clientMock.listAdminUsers).mockResolvedValue(makeListResponse([makeRow()], 1, 0));

    renderPage();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /prev/i })).toBeDisabled();
    });
    expect(screen.getByRole('button', { name: /next/i })).toBeDisabled();
  });

  it('navigates to the detail route when a row is clicked', async () => {
    vi.mocked(clientMock.listAdminUsers).mockResolvedValue(makeListResponse([makeRow()]));

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('founder@example.com')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('founder@example.com'));
    expect(navigateMock).toHaveBeenCalledWith('/admin/users/user-1');
  });

  it('debounces search input, resets offset, and queries with the term', async () => {
    vi.mocked(clientMock.listAdminUsers).mockResolvedValue(makeListResponse([makeRow()]));

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('founder@example.com')).toBeInTheDocument();
    });

    const input = screen.getByLabelText(/search founders/i);
    fireEvent.change(input, { target: { value: 'ada' } });

    // the 300ms debounce fires the query with the trimmed search term
    await waitFor(
      () => {
        expect(vi.mocked(clientMock.listAdminUsers)).toHaveBeenLastCalledWith({
          offset: 0,
          limit: 25,
          search: 'ada',
        });
      },
      { timeout: 1000 },
    );
  });
});
