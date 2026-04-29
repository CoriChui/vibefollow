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

import * as authClientMock from '../../lib/auth-client';
import { ProjectsPicker } from './index';

const mockGetProjects = vi.mocked(authClientMock.getProjects);
const mockCreateProject = vi.mocked(authClientMock.createProject);

const sampleProject = {
  id: 'proj-1',
  name: 'Acme SaaS',
  timezone: 'America/New_York',
  status: 'active',
  founderId: 'founder-1',
  createdAt: '2024-03-15T10:00:00.000Z',
  updatedAt: '2024-03-15T10:00:00.000Z',
};

function renderProjects() {
  return render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<ProjectsPicker />} />
        {/* Stub for the onboarding redirect target */}
        <Route path="/onboarding/project" element={<div>Onboarding</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('ProjectsPicker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorageMock.clear();
  });

  it('redirects to /onboarding/project when project list is empty', async () => {
    mockGetProjects.mockResolvedValueOnce([]);

    renderProjects();

    await waitFor(() => {
      // When no projects exist, the component redirects to the onboarding wizard
      expect(screen.getByText('Onboarding')).toBeInTheDocument();
    });
  });

  it('renders fetched project list', async () => {
    mockGetProjects.mockResolvedValueOnce([sampleProject]);

    renderProjects();

    await waitFor(() => {
      expect(screen.getByText('Acme SaaS')).toBeInTheDocument();
    });
    // The timezone appears in both the project card and the timezone <select> options
    expect(screen.getAllByText(/America\/New_York/).length).toBeGreaterThanOrEqual(1);
    // Status badge
    expect(screen.getByText('active')).toBeInTheDocument();
    // Date rendered via Luxon — format: '15 Mar 2024'
    expect(screen.getByText(/15 Mar 2024/)).toBeInTheDocument();
  });

  it('persists selected project id to localStorage', async () => {
    const user = userEvent.setup();
    mockGetProjects.mockResolvedValueOnce([sampleProject]);

    renderProjects();

    await waitFor(() => screen.getByText('Acme SaaS'));
    await user.click(screen.getByText('Acme SaaS'));

    expect(localStorage.getItem('arm.activeProjectId')).toBe('proj-1');
  });

  it('create-project form posts and re-fetches the list', async () => {
    const user = userEvent.setup();
    const existingProject = { ...sampleProject, id: 'proj-0', name: 'Existing' };
    const newProject = { ...sampleProject, id: 'proj-2', name: 'New Project' };

    // First fetch: one existing project (so we don't redirect); second fetch: after create
    mockGetProjects
      .mockResolvedValueOnce([existingProject])
      .mockResolvedValueOnce([existingProject, newProject]);
    mockCreateProject.mockResolvedValueOnce(newProject);

    renderProjects();

    await waitFor(() => screen.getByText('Existing'));

    // Fill the create form
    await user.type(screen.getByLabelText(/name/i), 'New Project');
    await user.click(screen.getByRole('button', { name: /create project/i }));

    await waitFor(() => {
      expect(mockCreateProject).toHaveBeenCalledWith({
        name: 'New Project',
        timezone: 'UTC',
      });
    });

    await waitFor(() => {
      expect(screen.getByText('New Project')).toBeInTheDocument();
    });
  });
});
