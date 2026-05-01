import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';

// ── localStorage shim ─────────────────────────────────────────────────────────
const _store: Record<string, string> = {};
const _localStorageMock = {
  getItem: (key: string): string | null => _store[key] ?? null,
  setItem: (key: string, value: string): void => {
    _store[key] = value;
  },
  removeItem: (key: string): void => {
    delete _store[key];
  },
  clear: (): void => {
    for (const k of Object.keys(_store)) {
      delete _store[k];
    }
  },
};
Object.defineProperty(globalThis, 'localStorage', {
  value: _localStorageMock,
  writable: true,
  configurable: true,
});
// ─────────────────────────────────────────────────────────────────────────────

vi.mock('@/lib/auth-client', () => ({
  createProject: vi.fn(),
  getProjects: vi.fn().mockResolvedValue([]),
}));

vi.mock('@/lib/use-wizard-state', () => ({
  useWizardState: vi.fn(),
}));

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const authClientMock = await import('@/lib/auth-client');
const useWizardStateMock = await import('@/lib/use-wizard-state');
const { Step1Project } = await import('./step-1-project');

function makeWizardHook() {
  const patchScratch = vi.fn();
  const setStep = vi.fn();
  vi.mocked(useWizardStateMock.useWizardState).mockReturnValue({
    state: { highestStep: 0, scratch: {} },
    setStep,
    patchScratch,
    reset: vi.fn(),
  });
  return { patchScratch, setStep };
}

describe('Step1Project', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  afterEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  it('renders project name and timezone inputs', () => {
    makeWizardHook();

    render(
      <MemoryRouter>
        <Step1Project />
      </MemoryRouter>,
    );

    expect(screen.getByLabelText('Project name')).toBeInTheDocument();
    expect(screen.getByLabelText('Project timezone')).toBeInTheDocument();
  });

  it('calls createProject with form values on submit', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    vi.mocked(authClientMock.createProject).mockResolvedValue({
      id: 'proj-new',
      name: 'Test SaaS',
      timezone: 'UTC',
      status: 'active',
      founderId: 'founder-1',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    });

    render(
      <MemoryRouter>
        <Step1Project />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('Project name'), 'Test SaaS');
    await user.click(screen.getByLabelText('Create project and continue'));

    await waitFor(() => {
      expect(authClientMock.createProject).toHaveBeenCalledWith({
        name: 'Test SaaS',
        timezone: 'UTC',
      });
    });
  });

  it('sets activeProjectId in localStorage after project creation', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    vi.mocked(authClientMock.createProject).mockResolvedValue({
      id: 'proj-created',
      name: 'My Project',
      timezone: 'UTC',
      status: 'active',
      founderId: 'founder-1',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    });

    render(
      <MemoryRouter>
        <Step1Project />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('Project name'), 'My Project');
    await user.click(screen.getByLabelText('Create project and continue'));

    await waitFor(() => {
      expect(_localStorageMock.getItem('arm.activeProjectId')).toBe('proj-created');
    });
  });

  it('shows error message when createProject fails', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    vi.mocked(authClientMock.createProject).mockRejectedValue(new Error('Name already taken'));

    render(
      <MemoryRouter>
        <Step1Project />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('Project name'), 'Duplicate');
    await user.click(screen.getByLabelText('Create project and continue'));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Name already taken');
    });
  });

  it('persists scratch state with project name and timezone', async () => {
    const user = userEvent.setup();
    const { patchScratch, setStep } = makeWizardHook();

    vi.mocked(authClientMock.createProject).mockResolvedValue({
      id: 'proj-xyz',
      name: 'Scratch Project',
      timezone: 'UTC',
      status: 'active',
      founderId: 'founder-1',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    });

    render(
      <MemoryRouter>
        <Step1Project />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('Project name'), 'Scratch Project');
    await user.click(screen.getByLabelText('Create project and continue'));

    await waitFor(() => {
      expect(patchScratch).toHaveBeenCalledWith(
        expect.objectContaining({ projectName: 'Scratch Project' }),
      );
      expect(setStep).toHaveBeenCalledWith(1);
    });
  });
});
