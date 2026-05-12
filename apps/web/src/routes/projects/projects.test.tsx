import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';

// Polyfill localStorage for jsdom environments that don't expose all methods
const localStorageMock = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => {
      store[key] = value;
    },
    removeItem: (key: string) => {
      delete store[key];
    },
    clear: () => {
      store = {};
    },
  };
})();
Object.defineProperty(globalThis, 'localStorage', {
  value: localStorageMock,
  writable: true,
});

// Use vi.mock with factory so mocks are hoisted correctly (no top-level variable references)
vi.mock('../../lib/auth-client', () => ({
  getProjects: vi.fn(),
  createProject: vi.fn(),
  me: vi.fn(),
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
  loginWithGoogle: vi.fn(),
}));

vi.mock('@/lib/projects-stats-client', () => ({
  fetchProjectStats: vi.fn(),
}));

import * as authClientMock from '../../lib/auth-client';
import * as statsClientMock from '@/lib/projects-stats-client';
import { AuthProvider } from '@/lib/auth-context';
import { ProjectsPicker } from './index';

const mockGetProjects = vi.mocked(authClientMock.getProjects);
const mockCreateProject = vi.mocked(authClientMock.createProject);
const mockFetchProjectStats = vi.mocked(statsClientMock.fetchProjectStats);

const sampleProject = {
  id: 'proj-1',
  name: 'Acme SaaS',
  timezone: 'America/New_York',
  status: 'active',
  founderId: 'founder-1',
  createdAt: '2024-03-15T10:00:00.000Z',
  updatedAt: '2024-03-15T10:00:00.000Z',
};

const defaultStats = {
  pendingDrafts: 0,
  repliesWaiting: 0,
  sentThisMonth: 12,
  replyRatePct: 8.3,
};

function renderProjects() {
  return render(
    <AuthProvider>
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<ProjectsPicker />} />
          <Route path="/onboarding/project" element={<div>Onboarding</div>} />
          <Route path="/onboarding" element={<div>Onboarding Home</div>} />
          <Route path="/projects/dashboard" element={<div>Dashboard</div>} />
          <Route path="/auth/login" element={<div>Login</div>} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
}

describe('ProjectsPicker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorageMock.clear();
    // Default: stats resolve immediately
    mockFetchProjectStats.mockResolvedValue(defaultStats);
  });

  it('shows oversized CreateProjectCard and onboarding link when project list is empty', async () => {
    mockGetProjects.mockResolvedValueOnce([]);

    renderProjects();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /create project/i })).toBeInTheDocument();
    });

    // Should NOT auto-redirect
    expect(screen.queryByText('Onboarding')).not.toBeInTheDocument();

    // Onboarding link present
    expect(screen.getByRole('link', { name: /finish onboarding/i })).toBeInTheDocument();
  });

  it('renders fetched project cards', async () => {
    mockGetProjects.mockResolvedValueOnce([sampleProject]);

    renderProjects();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Acme SaaS/i })).toBeInTheDocument();
    });
    // Status badge
    expect(screen.getByText('active')).toBeInTheDocument();
    // CreateProjectCard also present at the end
    expect(screen.getByRole('button', { name: /create project/i })).toBeInTheDocument();
  });

  it('persists selected project id to localStorage and navigates to dashboard', async () => {
    const user = userEvent.setup();
    mockGetProjects.mockResolvedValueOnce([sampleProject]);
    // Explicitly mark this project as fully onboarded so the click goes to
    // /dashboard, not /onboarding (picker treats missing markers as "needs
    // onboarding"). R16 changed the post-pick landing surface from queue to
    // the unified dashboard.
    localStorageMock.setItem('arm.onboarding.proj-1', JSON.stringify({ highestStep: 8 }));

    renderProjects();

    await waitFor(() => screen.getByRole('button', { name: /Acme SaaS/i }));
    await user.click(screen.getByRole('button', { name: /Acme SaaS/i }));

    expect(localStorage.getItem('arm.activeProjectId')).toBe('proj-1');
    await waitFor(() => {
      expect(screen.getByText('Dashboard')).toBeInTheDocument();
    });
  });

  it('active project card uses the orange border (not the default charcoal)', async () => {
    localStorageMock.setItem('arm.activeProjectId', 'proj-1');
    mockGetProjects.mockResolvedValueOnce([sampleProject]);

    renderProjects();

    const card = await waitFor(() => screen.getByRole('button', { name: /Acme SaaS/i }));
    expect(card.className).toMatch(/border-orange/);
    expect(card.className).not.toMatch(/border-charcoal(?!\w)/);
  });

  it('projects with higher urgency render before lower urgency', async () => {
    const urgentProject = {
      ...sampleProject,
      id: 'proj-2',
      name: 'Urgent Project',
      updatedAt: '2024-01-01T00:00:00.000Z',
    };
    const calmProject = {
      ...sampleProject,
      id: 'proj-1',
      name: 'Calm Project',
      updatedAt: '2024-01-01T00:00:00.000Z',
    };
    mockGetProjects.mockResolvedValueOnce([calmProject, urgentProject]);
    mockFetchProjectStats.mockImplementation(async (id: string) => {
      if (id === 'proj-2')
        return { pendingDrafts: 5, repliesWaiting: 3, sentThisMonth: 10, replyRatePct: null };
      return { pendingDrafts: 0, repliesWaiting: 0, sentThisMonth: 5, replyRatePct: null };
    });

    renderProjects();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Urgent Project/i })).toBeInTheDocument();
    });

    const buttons = screen.getAllByRole('button');
    const urgentIdx = buttons.findIndex((b) =>
      b.getAttribute('aria-label')?.includes('Urgent Project'),
    );
    const calmIdx = buttons.findIndex((b) =>
      b.getAttribute('aria-label')?.includes('Calm Project'),
    );
    expect(urgentIdx).toBeLessThan(calmIdx);
  });

  it('CreateProjectCard renders at the end of the grid', async () => {
    mockGetProjects.mockResolvedValueOnce([sampleProject]);

    renderProjects();

    await waitFor(() => screen.getByRole('button', { name: /Acme SaaS/i }));

    const buttons = screen.getAllByRole('button');
    const createIdx = buttons.findIndex((b) => b.getAttribute('aria-label') === 'Create project');
    const projectIdx = buttons.findIndex((b) =>
      b.getAttribute('aria-label')?.includes('Acme SaaS'),
    );
    expect(projectIdx).toBeLessThan(createIdx);
  });

  it('renders loading skeletons before stats arrive', async () => {
    // Keep stats pending indefinitely
    mockFetchProjectStats.mockImplementation(() => new Promise(() => {}));
    mockGetProjects.mockResolvedValueOnce([sampleProject]);

    renderProjects();

    await waitFor(() => screen.getByRole('button', { name: /Acme SaaS/i }));

    // Skeletons should be present while stats are loading
    const card = screen.getByRole('button', { name: /Acme SaaS/i });
    const skeletons = card.querySelectorAll('.animate-pulse');
    expect(skeletons.length).toBeGreaterThan(0);
  });

  it('create-project form posts then navigates the founder into onboarding', async () => {
    const user = userEvent.setup();
    const existingProject = { ...sampleProject, id: 'proj-0', name: 'Existing' };
    const newProject = { ...sampleProject, id: 'proj-2', name: 'New Project' };

    mockGetProjects.mockResolvedValueOnce([existingProject]);
    mockCreateProject.mockResolvedValueOnce(newProject);

    renderProjects();

    await waitFor(() => screen.getByRole('button', { name: /Existing/i }));

    // Open the create dialog via the CreateProjectCard
    await user.click(screen.getByRole('button', { name: /create project/i }));

    // Dialog should now be visible
    await waitFor(() => screen.getByLabelText(/name/i));

    // Fill the create form
    await user.type(screen.getByLabelText(/name/i), 'New Project');
    await user.click(screen.getByRole('button', { name: /create project/i }));

    await waitFor(() => {
      expect(mockCreateProject).toHaveBeenCalledWith({
        name: 'New Project',
        timezone: 'UTC',
      });
    });

    // Founder is now on /onboarding/project — the picker is no longer visible.
    await waitFor(() => {
      expect(screen.getByText('Onboarding')).toBeInTheDocument();
    });

    // The new project is active + marked as wizard-incomplete in localStorage so
    // a later picker click resumes onboarding rather than dropping into the queue.
    // Scratch fields are seeded so step-1 prefills name/timezone instead of
    // showing an empty input next to "Project already created".
    expect(localStorageMock.getItem('arm.activeProjectId')).toBe('proj-2');
    expect(localStorageMock.getItem('arm.onboarding.proj-2')).toBe(
      JSON.stringify({
        highestStep: 0,
        scratch: { projectName: 'New Project', projectTimezone: 'America/New_York' },
      }),
    );
  });
});
