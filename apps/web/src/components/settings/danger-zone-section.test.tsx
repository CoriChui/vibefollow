/**
 * DangerZoneSection — delete-project confirmation dialog.
 *
 * Tests: disable/enable guard, success with remaining project,
 * success with no remaining projects, and error state.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

// ── localStorage shim ─────────────────────────────────────────────────────────
const _localStorageStore: Record<string, string> = {};
const _localStorageMock = {
  getItem: (key: string): string | null => _localStorageStore[key] ?? null,
  setItem: (key: string, value: string): void => {
    _localStorageStore[key] = value;
  },
  removeItem: (key: string): void => {
    delete _localStorageStore[key];
  },
  clear: (): void => {
    for (const k of Object.keys(_localStorageStore)) {
      delete _localStorageStore[k];
    }
  },
};
Object.defineProperty(globalThis, 'localStorage', {
  value: _localStorageMock,
  writable: true,
  configurable: true,
});
// ─────────────────────────────────────────────────────────────────────────────

vi.mock('@/lib/auth-client', async (orig) => {
  const actual = await orig<typeof import('@/lib/auth-client')>();
  return {
    ...actual,
    getProjects: vi.fn(),
    deleteProject: vi.fn(),
  };
});

const mockNavigate = vi.fn();
vi.mock('react-router', async (orig) => {
  const actual = await orig<typeof import('react-router')>();
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

const { getProjects, deleteProject } = await import('@/lib/auth-client');
const { DangerZoneSection } = await import('./danger-zone-section');

function renderSection(props: { projectId?: string; projectName?: string } = {}) {
  return render(
    <MemoryRouter>
      <DangerZoneSection
        projectId={props.projectId ?? 'p1'}
        projectName={props.projectName ?? 'Acme'}
      />
    </MemoryRouter>,
  );
}

describe('DangerZoneSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('confirm button is disabled until typed name matches projectName exactly', async () => {
    vi.mocked(getProjects).mockResolvedValue([]);
    renderSection();

    // Open the dialog
    fireEvent.click(screen.getByRole('button', { name: /delete project/i }));

    const confirmBtn = screen.getByRole('button', { name: 'Confirm delete project' });
    expect((confirmBtn as HTMLButtonElement).disabled).toBe(true);

    const input = screen.getByLabelText(/type/i);

    // Partial name → still disabled
    fireEvent.change(input, { target: { value: 'Acm' } });
    expect((confirmBtn as HTMLButtonElement).disabled).toBe(true);

    // Exact name → enabled
    fireEvent.change(input, { target: { value: 'Acme' } });
    expect((confirmBtn as HTMLButtonElement).disabled).toBe(false);

    // Extra char → disabled again
    fireEvent.change(input, { target: { value: 'Acmex' } });
    expect((confirmBtn as HTMLButtonElement).disabled).toBe(true);
  });

  it('on confirm: deleteProject called, arm.activeProjectId repointed, navigate to /projects', async () => {
    vi.mocked(deleteProject).mockResolvedValue({ id: 'p1' });
    vi.mocked(getProjects).mockResolvedValue([
      {
        id: 'p2',
        name: 'Beta',
        timezone: 'UTC',
        status: 'active',
        founderId: 'f1',
        createdAt: '',
        updatedAt: '',
        homepageUrl: null,
      },
    ]);

    renderSection();

    // Open dialog
    fireEvent.click(screen.getByRole('button', { name: /delete project/i }));
    const input = screen.getByLabelText(/type/i);
    fireEvent.change(input, { target: { value: 'Acme' } });

    const confirmBtn = screen.getByRole('button', { name: 'Confirm delete project' });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(deleteProject).toHaveBeenCalledWith('p1');
    });

    await waitFor(() => {
      expect(localStorage.getItem('arm.activeProjectId')).toBe('p2');
      expect(mockNavigate).toHaveBeenCalledWith('/projects', { replace: true });
    });
  });

  it('on confirm with no remaining projects: arm.activeProjectId cleared, navigate to /projects', async () => {
    vi.mocked(deleteProject).mockResolvedValue({ id: 'p1' });
    // getProjects returns empty after deletion
    vi.mocked(getProjects).mockResolvedValue([]);

    // Pre-seed a value so we can confirm it gets removed
    localStorage.setItem('arm.activeProjectId', 'p1');

    renderSection();

    fireEvent.click(screen.getByRole('button', { name: /delete project/i }));
    const input = screen.getByLabelText(/type/i);
    fireEvent.change(input, { target: { value: 'Acme' } });

    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete project' }));

    await waitFor(() => {
      expect(deleteProject).toHaveBeenCalledWith('p1');
    });

    await waitFor(() => {
      expect(localStorage.getItem('arm.activeProjectId')).toBeNull();
      expect(mockNavigate).toHaveBeenCalledWith('/projects', { replace: true });
    });
  });

  it('on deleteProject rejection: shows inline error, does NOT navigate, does NOT touch localStorage', async () => {
    vi.mocked(deleteProject).mockRejectedValue(new Error('server exploded'));
    // getProjects not expected to be called after a failed delete
    vi.mocked(getProjects).mockResolvedValue([]);

    localStorage.setItem('arm.activeProjectId', 'p1');

    renderSection();

    fireEvent.click(screen.getByRole('button', { name: /delete project/i }));
    const input = screen.getByLabelText(/type/i);
    fireEvent.change(input, { target: { value: 'Acme' } });

    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete project' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeTruthy();
      expect(screen.getByRole('alert').textContent).toMatch(/server exploded/);
    });

    expect(mockNavigate).not.toHaveBeenCalled();
    expect(localStorage.getItem('arm.activeProjectId')).toBe('p1');
  });
});
