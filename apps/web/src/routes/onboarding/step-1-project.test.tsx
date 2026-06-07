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
  updateProjectDetails: vi.fn().mockResolvedValue({
    id: 'proj-new',
    name: 'Test SaaS',
    timezone: 'UTC',
    homepageUrl: null,
  }),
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
const { Step1Project, deriveProjectName } = await import('./step-1-project');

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

// ── deriveProjectName unit tests ──────────────────────────────────────────────
describe('deriveProjectName', () => {
  it('strips scheme and www, drops TLD, capitalizes: https://www.vibereception.com/', () => {
    expect(deriveProjectName('https://www.vibereception.com/')).toBe('Vibereception');
  });

  it('handles multi-label host — uses registrable label: app.foo.io → Foo', () => {
    expect(deriveProjectName('app.foo.io')).toBe('Foo');
  });

  it('strips bare domain without www: testsaas.com → Testsaas', () => {
    expect(deriveProjectName('testsaas.com')).toBe('Testsaas');
  });

  it('handles https:// without www: https://startclaw.ai', () => {
    expect(deriveProjectName('https://startclaw.ai')).toBe('Startclaw');
  });

  it('handles http:// scheme', () => {
    expect(deriveProjectName('http://myapp.co')).toBe('Myapp');
  });

  it('falls back to raw host for IP address', () => {
    expect(deriveProjectName('http://192.168.1.1')).toBe('192.168.1.1');
  });

  it('falls back to raw host for garbage/localhost', () => {
    expect(deriveProjectName('localhost')).toBe('localhost');
  });

  it('returns empty string for empty input', () => {
    expect(deriveProjectName('')).toBe('');
  });

  it('returns empty string for whitespace', () => {
    expect(deriveProjectName('   ')).toBe('');
  });

  it('handles subdomain.example.co.uk → Example', () => {
    expect(deriveProjectName('subdomain.example.co.uk')).toBe('Example');
  });

  it('handles path after domain: https://app.stripe.com/dashboard → Stripe', () => {
    expect(deriveProjectName('https://app.stripe.com/dashboard')).toBe('Stripe');
  });
});
// ─────────────────────────────────────────────────────────────────────────────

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

  it('renders homepage URL as lead field and project name as secondary input; no timezone selector', () => {
    makeWizardHook();

    render(
      <MemoryRouter>
        <Step1Project />
      </MemoryRouter>,
    );

    expect(screen.getByLabelText('Homepage URL')).toBeInTheDocument();
    expect(screen.getByLabelText('Project name')).toBeInTheDocument();
    // Timezone selector MUST NOT appear on this screen
    expect(screen.queryByLabelText('Project timezone')).not.toBeInTheDocument();
  });

  it('auto-fills project name when URL is typed', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    render(
      <MemoryRouter>
        <Step1Project />
      </MemoryRouter>,
    );

    const urlInput = screen.getByLabelText('Homepage URL');
    await user.type(urlInput, 'https://www.vibereception.com/');

    expect(screen.getByLabelText('Project name')).toHaveValue('Vibereception');
  });

  it('auto-fills name for multi-label host: app.foo.io → Foo', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    render(
      <MemoryRouter>
        <Step1Project />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('Homepage URL'), 'app.foo.io');
    expect(screen.getByLabelText('Project name')).toHaveValue('Foo');
  });

  it('stops auto-syncing name once the founder manually edits it', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    render(
      <MemoryRouter>
        <Step1Project />
      </MemoryRouter>,
    );

    // Type URL → name auto-fills
    await user.type(screen.getByLabelText('Homepage URL'), 'testsaas.com');
    expect(screen.getByLabelText('Project name')).toHaveValue('Testsaas');

    // Founder manually edits the name
    const nameInput = screen.getByLabelText('Project name');
    await user.clear(nameInput);
    await user.type(nameInput, 'My Custom Name');

    // Now change the URL — name must NOT be overwritten
    const urlInput = screen.getByLabelText('Homepage URL');
    await user.clear(urlInput);
    await user.type(urlInput, 'otherdomain.com');

    expect(screen.getByLabelText('Project name')).toHaveValue('My Custom Name');
  });

  it('clears auto-filled name when URL is cleared (no touch)', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    render(
      <MemoryRouter>
        <Step1Project />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('Homepage URL'), 'testsaas.com');
    expect(screen.getByLabelText('Project name')).toHaveValue('Testsaas');

    await user.clear(screen.getByLabelText('Homepage URL'));
    expect(screen.getByLabelText('Project name')).toHaveValue('');
  });

  it('does NOT overwrite a saved name on re-entry when the URL is typed', async () => {
    const user = userEvent.setup();
    // Re-entry: a project name was saved in a prior session. A saved name
    // counts as "touched" — typing the URL must not clobber it.
    vi.mocked(useWizardStateMock.useWizardState).mockReturnValue({
      state: { highestStep: 1, scratch: { projectName: 'Founder Chosen Name' } },
      setStep: vi.fn(),
      patchScratch: vi.fn(),
      reset: vi.fn(),
      refetch: vi.fn().mockResolvedValue(undefined),
      loading: false,
    });

    render(
      <MemoryRouter>
        <Step1Project />
      </MemoryRouter>,
    );

    expect(screen.getByLabelText('Project name')).toHaveValue('Founder Chosen Name');

    await user.type(screen.getByLabelText('Homepage URL'), 'newdomain.com');

    expect(screen.getByLabelText('Project name')).toHaveValue('Founder Chosen Name');
  });

  it('shows an error when submitting with an empty name (URL cleared pre-touch)', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    render(
      <MemoryRouter>
        <Step1Project />
      </MemoryRouter>,
    );

    // Type URL → name auto-fills → clear URL → name empties (no manual touch)
    await user.type(screen.getByLabelText('Homepage URL'), 'testsaas.com');
    expect(screen.getByLabelText('Project name')).toHaveValue('Testsaas');
    await user.clear(screen.getByLabelText('Homepage URL'));
    expect(screen.getByLabelText('Project name')).toHaveValue('');

    // Re-type a URL so the URL check passes, leaving the empty name as the
    // blocker — submit must surface a visible error, not silently no-op.
    await user.type(screen.getByLabelText('Homepage URL'), 'testsaas.com');
    // Force the name empty again (URL re-fills it), so we explicitly clear it.
    await user.clear(screen.getByLabelText('Project name'));
    await user.click(screen.getByLabelText('Create project and continue'));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/name.*required|required/i);
    });
    expect(authClientMock.createProject).not.toHaveBeenCalled();
  });

  it('skip-import path requires a typed name (no URL to derive from)', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    render(
      <MemoryRouter>
        <Step1Project />
      </MemoryRouter>,
    );

    // Click skip without typing a name
    await user.click(screen.getByLabelText('Skip site import'));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/name.*required|required/i);
    });
    expect(authClientMock.createProject).not.toHaveBeenCalled();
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

    await user.type(screen.getByLabelText('Homepage URL'), 'testsaas.com');
    // Name auto-fills; submit with auto-derived name
    await user.click(screen.getByLabelText('Create project and continue'));

    await waitFor(() => {
      expect(authClientMock.createProject).toHaveBeenCalledWith({
        name: 'Testsaas',
        timezone: expect.any(String),
      });
    });
    await waitFor(() => {
      expect(onboardingClientMock.startAutoImport).toHaveBeenCalledWith(
        'proj-new',
        'https://testsaas.com',
      );
    });
    // The submit fires-and-navigates to the reveal surface immediately.
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/onboarding/reveal');
    });
    // The submit does NOT write productFacts to scratch.
    expect(patchScratch).not.toHaveBeenCalledWith(
      expect.objectContaining({ productFacts: expect.anything() }),
    );
    // The per-project scratch must also be free of productFacts.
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

    await user.type(screen.getByLabelText('Homepage URL'), 'duplicate.com');
    await user.click(screen.getByLabelText('Create project and continue'));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Name already taken');
    });
  });

  it('persists scratch state with project name', async () => {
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

    await user.type(screen.getByLabelText('Homepage URL'), 'scratch.co');
    // Name auto-fills from URL; override it to force the exact name
    const nameInput = screen.getByLabelText('Project name');
    await user.clear(nameInput);
    await user.type(nameInput, 'Scratch Project');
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

    // Must type a name since no URL to derive from
    await user.type(screen.getByLabelText('Project name'), 'Headless');
    await user.click(screen.getByLabelText('Skip site import'));

    await waitFor(() => {
      expect(authClientMock.createProject).toHaveBeenCalled();
      expect(onboardingClientMock.startAutoImport).not.toHaveBeenCalled();
      expect(setStep).toHaveBeenCalledWith(1);
    });
  });

  it('headline copy contains URL-first framing ("What do you sell")', () => {
    makeWizardHook();

    render(
      <MemoryRouter>
        <Step1Project />
      </MemoryRouter>,
    );

    // The heading must lead with a "What do you sell?" framing
    const heading = screen.getByRole('heading');
    expect(heading.textContent?.toLowerCase()).toMatch(/sell|product|what/);
  });
});
