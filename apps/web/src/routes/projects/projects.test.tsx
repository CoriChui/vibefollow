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
      </Routes>
    </MemoryRouter>,
  );
}

describe('ProjectsPicker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorageMock.clear();
  });

  it('shows CTA when project list is empty', async () => {
    mockGetProjects.mockResolvedValueOnce([]);

    renderProjects();

    await waitFor(() => {
      expect(screen.getByText(/no projects yet/i)).toBeInTheDocument();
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
    const newProject = { ...sampleProject, id: 'proj-2', name: 'New Project' };

    // First fetch: empty; second fetch: after create
    mockGetProjects.mockResolvedValueOnce([]).mockResolvedValueOnce([newProject]);
    mockCreateProject.mockResolvedValueOnce(newProject);

    renderProjects();

    await waitFor(() => screen.getByText(/no projects yet/i));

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
