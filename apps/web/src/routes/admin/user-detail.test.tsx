import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { AdminUserDetail, AdminUserProjectDetail } from '@/lib/admin-users-client';

vi.mock('@/lib/admin-users-client', () => ({
  getAdminUser: vi.fn(),
}));

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const clientMock = await import('@/lib/admin-users-client');
const { AdminUserDetailPage } = await import('./user-detail');

function makeProject(overrides: Partial<AdminUserProjectDetail> = {}): AdminUserProjectDetail {
  return {
    id: 'proj-1',
    name: 'Acme Onboarding',
    homepageUrl: 'https://acme.io',
    status: 'active',
    onboardingCompletedStep: 8,
    draftGenerationStrategy: 'per_user_sonnet',
    language: 'en',
    createdAt: '2026-01-01T10:00:00Z',
    vibe: 'friendly',
    brandScrapedAt: '2026-01-01T10:05:00Z',
    kbSources: 3,
    kbChunks: 120,
    trackedUsers: 50,
    events: 80,
    drafts: { total: 30, byStatus: { pending: 5, auto_sent: 25 } },
    emailsSent: 25,
    domain: { name: 'acme.io', dkimVerified: true },
    activeEnrollments: 12,
    mailingAddressSet: true,
    ...overrides,
  };
}

function makeDetail(overrides: Partial<AdminUserDetail> = {}): AdminUserDetail {
  return {
    id: 'user-1',
    email: 'founder@example.com',
    name: 'Ada Founder',
    createdAt: '2026-01-01T09:00:00Z',
    lastLoginAt: '2026-01-02T09:00:00Z',
    plan: 'startup',
    planExpiresAt: null,
    status: 'active',
    authMethod: 'google',
    viaDemo: true,
    demoDomain: 'acme.io',
    projects: [makeProject()],
    ...overrides,
  };
}

function renderWithRoute(id = 'user-1') {
  return render(
    <MemoryRouter initialEntries={[`/admin/users/${id}`]}>
      <Routes>
        <Route path="/admin/users/:id" element={<AdminUserDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('AdminUserDetailPage route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('renders the founder header profile', async () => {
    vi.mocked(clientMock.getAdminUser).mockResolvedValue({ data: makeDetail() });

    renderWithRoute();

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: 'Ada Founder' })).toBeInTheDocument();
    });
    expect(screen.getByText('founder@example.com')).toBeInTheDocument();
    expect(screen.getByText('startup')).toBeInTheDocument();
    expect(screen.getByText('google')).toBeInTheDocument();
    // origin + demo domain
    expect(screen.getByText('Demo')).toBeInTheDocument();
    expect(screen.getAllByText('acme.io').length).toBeGreaterThan(0);
  });

  it('renders one card per project with all detail fields', async () => {
    vi.mocked(clientMock.getAdminUser).mockResolvedValue({ data: makeDetail() });

    renderWithRoute();

    await waitFor(() => {
      expect(screen.getByText('Acme Onboarding')).toBeInTheDocument();
    });
    expect(screen.getByText('per_user_sonnet')).toBeInTheDocument();
    expect(screen.getByText('friendly')).toBeInTheDocument();
    // KB and counts
    expect(screen.getByText('120')).toBeInTheDocument();
    // drafts by status chips
    expect(screen.getByText(/pending: 5/)).toBeInTheDocument();
    expect(screen.getByText(/auto_sent: 25/)).toBeInTheDocument();
    // domain + DKIM
    expect(screen.getByText('✓ DKIM')).toBeInTheDocument();
    // mailing address set
    expect(screen.getByText('✓ set')).toBeInTheDocument();
  });

  it('shows DKIM-unverified marker when the domain is not verified', async () => {
    vi.mocked(clientMock.getAdminUser).mockResolvedValue({
      data: makeDetail({
        projects: [makeProject({ domain: { name: 'acme.io', dkimVerified: false } })],
      }),
    });

    renderWithRoute();

    await waitFor(() => {
      expect(screen.getByText('✗ DKIM')).toBeInTheDocument();
    });
  });

  it('renders the no-projects empty state', async () => {
    vi.mocked(clientMock.getAdminUser).mockResolvedValue({
      data: makeDetail({ projects: [] }),
    });

    renderWithRoute();

    await waitFor(() => {
      expect(screen.getByText(/no projects yet/i)).toBeInTheDocument();
    });
  });

  it('shows a 404 error state when the founder is not found', async () => {
    vi.mocked(clientMock.getAdminUser).mockRejectedValue(new Error('User not found'));

    renderWithRoute('bad-id');

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('User not found');
    });
  });

  it('renders a back-to-users link', async () => {
    vi.mocked(clientMock.getAdminUser).mockResolvedValue({ data: makeDetail() });

    renderWithRoute();

    const back = await screen.findByRole('link', { name: /back to users/i });
    expect(back.getAttribute('href')).toBe('/admin/users');
  });
});
