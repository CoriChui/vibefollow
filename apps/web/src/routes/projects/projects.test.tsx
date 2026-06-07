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
import { ProjectsPicker, isWizardIncompleteForProject, resumeStepPathForProject } from './index';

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

  it('auto-redirects to onboarding step 1 when the founder has zero projects', async () => {
    // Zero projects = nothing for the founder to pick. The picker has no creation
    // UI of its own anymore (step 1 hosts the same name + timezone form), so the
    // picker route forwards straight into the wizard.
    mockGetProjects.mockResolvedValueOnce([]);

    renderProjects();

    // The /onboarding/project route placeholder renders the literal "Onboarding"
    // text — its presence is the redirect signal.
    await waitFor(() => {
      expect(screen.getByText('Onboarding')).toBeInTheDocument();
    });

    // The picker UI must not be visible.
    expect(screen.queryByRole('button', { name: /create project/i })).not.toBeInTheDocument();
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
    // sampleProject has no onboardingCompletedStep → undefined → treated as
    // complete → navigates to dashboard, not onboarding.
    mockGetProjects.mockResolvedValueOnce([sampleProject]);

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

    // Sort re-runs whenever statsByProject settles. Until both projects have
    // resolved stats, both report urgency=0 (loading state) and the sort
    // preserves input order ([calm, urgent]) — the urgent jumps ahead only
    // after stats arrive. Asserting inside waitFor retries until the sort
    // has settled rather than snapshotting mid-flight.
    await waitFor(() => {
      const buttons = screen.getAllByRole('button');
      const urgentIdx = buttons.findIndex((b) =>
        b.getAttribute('aria-label')?.includes('Urgent Project'),
      );
      const calmIdx = buttons.findIndex((b) =>
        b.getAttribute('aria-label')?.includes('Calm Project'),
      );
      expect(urgentIdx).toBeLessThan(calmIdx);
    });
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

  it('clicking the CreateProjectCard navigates straight to onboarding step 1', async () => {
    // The picker dialog was removed — step 1 of onboarding owns the same form.
    // Clicking the "Create project" tile should send the founder there, with no
    // API call and no in-picker form to fill.
    const user = userEvent.setup();
    const existingProject = { ...sampleProject, id: 'proj-0', name: 'Existing' };

    mockGetProjects.mockResolvedValueOnce([existingProject]);

    renderProjects();

    await waitFor(() => screen.getByRole('button', { name: /Existing/i }));

    await user.click(screen.getByRole('button', { name: /create project/i }));

    await waitFor(() => {
      expect(screen.getByText('Onboarding')).toBeInTheDocument();
    });

    // No project was created — step 1 owns that responsibility now.
    expect(mockCreateProject).not.toHaveBeenCalled();
  });
});

// ── Resume / completion semantics (collapsed wizard) ──────────────────────────
// New contract after wizard collapse:
//   0 = project not created / step-1 incomplete
//   1 = project created (resume at reveal)
//   >=2 = onboarding complete (legacy wizard wrote up to 6)

function makeProject(step: number | undefined): Parameters<typeof isWizardIncompleteForProject>[0] {
  return {
    id: 'proj-x',
    name: 'Test',
    timezone: 'UTC',
    status: 'active',
    founderId: 'f-1',
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
    onboardingCompletedStep: step,
  };
}

describe('isWizardIncompleteForProject', () => {
  it('returns true for step 0 (step-1 not done)', () => {
    expect(isWizardIncompleteForProject(makeProject(0))).toBe(true);
  });

  it('returns true for step 1 (project created, reveal not visited)', () => {
    expect(isWizardIncompleteForProject(makeProject(1))).toBe(true);
  });

  it('returns false for step 2 (complete)', () => {
    expect(isWizardIncompleteForProject(makeProject(2))).toBe(false);
  });

  it('returns false for legacy step 3 (old wizard mid-flight → treat as complete)', () => {
    expect(isWizardIncompleteForProject(makeProject(3))).toBe(false);
  });

  it('returns false for legacy step 5 (old wizard complete)', () => {
    expect(isWizardIncompleteForProject(makeProject(5))).toBe(false);
  });

  it('returns false for legacy step 6 (old wizard max value)', () => {
    expect(isWizardIncompleteForProject(makeProject(6))).toBe(false);
  });

  it('returns false when onboardingCompletedStep is undefined (missing field)', () => {
    expect(isWizardIncompleteForProject(makeProject(undefined))).toBe(false);
  });
});

describe('resumeStepPathForProject', () => {
  it('step 0 → /onboarding/project (start from the beginning)', () => {
    expect(resumeStepPathForProject(makeProject(0))).toBe('/onboarding/project');
  });

  it('step 1 → /onboarding/reveal (project created, resume at reveal)', () => {
    expect(resumeStepPathForProject(makeProject(1))).toBe('/onboarding/reveal');
  });

  it('step 2 → /projects/dashboard (complete)', () => {
    expect(resumeStepPathForProject(makeProject(2))).toBe('/projects/dashboard');
  });

  it('legacy step 3 → /projects/dashboard (old mid-wizard → dashboard)', () => {
    expect(resumeStepPathForProject(makeProject(3))).toBe('/projects/dashboard');
  });

  it('legacy step 4 → /projects/dashboard', () => {
    expect(resumeStepPathForProject(makeProject(4))).toBe('/projects/dashboard');
  });

  it('legacy step 5 → /projects/dashboard', () => {
    expect(resumeStepPathForProject(makeProject(5))).toBe('/projects/dashboard');
  });

  it('legacy step 6 → /projects/dashboard', () => {
    expect(resumeStepPathForProject(makeProject(6))).toBe('/projects/dashboard');
  });

  it('undefined step → /projects/dashboard (missing field treated as complete)', () => {
    expect(resumeStepPathForProject(makeProject(undefined))).toBe('/projects/dashboard');
  });
});
