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

vi.mock('@/lib/onboarding-client', () => ({
  startAutoImport: vi.fn().mockResolvedValue({ status: 'queued' }),
}));

vi.mock('@/lib/use-wizard-state', () => ({
  useWizardState: vi.fn(),
}));

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const mockNavigate = vi.fn();
vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

const authClientMock = await import('@/lib/auth-client');
const onboardingClientMock = await import('@/lib/onboarding-client');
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
    refetch: vi.fn().mockResolvedValue(undefined),
    loading: false,
  });
  return { patchScratch, setStep };
}

describe('Step1Project', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockNavigate.mockReset();
    _localStorageMock.clear();
  });

  afterEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  it('renders project name, homepage URL, and timezone inputs', () => {
    makeWizardHook();

    render(
      <MemoryRouter>
        <Step1Project />
      </MemoryRouter>,
    );

    expect(screen.getByLabelText('Project name')).toBeInTheDocument();
    expect(screen.getByLabelText('Homepage URL')).toBeInTheDocument();
    expect(screen.getByLabelText('Project timezone')).toBeInTheDocument();
  });

  it('calls createProject and startAutoImport on submit with name + URL, then navigates immediately', async () => {
    const user = userEvent.setup();
    const { patchScratch } = makeWizardHook();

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
    await user.type(screen.getByLabelText('Homepage URL'), 'testsaas.com');
    await user.click(screen.getByLabelText('Create project and continue'));

    await waitFor(() => {
      expect(authClientMock.createProject).toHaveBeenCalledWith({
        name: 'Test SaaS',
        timezone: 'UTC',
      });
    });
    await waitFor(() => {
      expect(onboardingClientMock.startAutoImport).toHaveBeenCalledWith(
        'proj-new',
        'https://testsaas.com',
      );
    });
    // The submit fires-and-navigates to the reveal surface immediately —
    // no blocking "Reading your site" screen.
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/onboarding/reveal');
    });
    // The submit does NOT write productFacts to scratch — only homepageUrl.
    expect(patchScratch).not.toHaveBeenCalledWith(
      expect.objectContaining({ productFacts: expect.anything() }),
    );
    // The per-project scratch (written straight to localStorage by
    // patchScratchForProject) must also be free of productFacts.
    const storedRaw = _localStorageMock.getItem('arm.onboarding.proj-new');
    expect(storedRaw).not.toBeNull();
    const stored = JSON.parse(storedRaw as string) as { scratch?: Record<string, unknown> };
    expect(stored.scratch ?? {}).not.toHaveProperty('productFacts');
  });

  it('shows inline error and stays when startAutoImport rejects', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    vi.mocked(authClientMock.createProject).mockResolvedValue({
      id: 'proj-err',
      name: 'ErrorSaaS',
      timezone: 'UTC',
      status: 'active',
      founderId: 'founder-1',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    });
    vi.mocked(onboardingClientMock.startAutoImport).mockRejectedValueOnce(
      new Error('URL returned HTTP 404'),
    );

    render(
      <MemoryRouter>
        <Step1Project />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('Project name'), 'ErrorSaaS');
    await user.type(screen.getByLabelText('Homepage URL'), 'errorsaas.com');
    await user.click(screen.getByLabelText('Create project and continue'));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('URL returned HTTP 404');
    });
    // The form is still visible — not navigated away.
    expect(screen.getByLabelText('Create project and continue')).toBeInTheDocument();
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
    await user.type(screen.getByLabelText('Homepage URL'), 'myproject.io');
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
    await user.type(screen.getByLabelText('Homepage URL'), 'duplicate.com');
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
    await user.type(screen.getByLabelText('Homepage URL'), 'scratch.co');
    await user.click(screen.getByLabelText('Create project and continue'));

    await waitFor(() => {
      expect(patchScratch).toHaveBeenCalledWith(
        expect.objectContaining({ projectName: 'Scratch Project' }),
      );
      expect(setStep).toHaveBeenCalledWith(1);
    });
  });

  it('"No public site" skip path creates project without crawling', async () => {
    const user = userEvent.setup();
    const { setStep } = makeWizardHook();

    vi.mocked(authClientMock.createProject).mockResolvedValue({
      id: 'proj-headless',
      name: 'Headless',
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

    await user.type(screen.getByLabelText('Project name'), 'Headless');
    await user.click(screen.getByLabelText('Skip site import'));

    await waitFor(() => {
      expect(authClientMock.createProject).toHaveBeenCalled();
      expect(onboardingClientMock.startAutoImport).not.toHaveBeenCalled();
      expect(setStep).toHaveBeenCalledWith(1);
    });
  });
});
