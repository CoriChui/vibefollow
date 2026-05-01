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

vi.mock('@/lib/onboarding-client', () => ({
  autoImportProductFacts: vi.fn(),
}));

vi.mock('@/lib/use-wizard-state', () => ({
  useWizardState: vi.fn(),
}));

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const onboardingClientMock = await import('@/lib/onboarding-client');
const useWizardStateMock = await import('@/lib/use-wizard-state');
const { Step2SiteRead } = await import('./step-2-site-read');

function makeWizardHook() {
  const patchScratch = vi.fn();
  const setStep = vi.fn();
  vi.mocked(useWizardStateMock.useWizardState).mockReturnValue({
    state: { highestStep: 1, scratch: {} },
    setStep,
    patchScratch,
    reset: vi.fn(),
  });
  return { patchScratch, setStep };
}

describe('Step2SiteRead', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');
  });

  afterEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  it('renders the homepage URL input and import button', () => {
    makeWizardHook();

    render(
      <MemoryRouter>
        <Step2SiteRead />
      </MemoryRouter>,
    );

    expect(screen.getByLabelText('Homepage URL')).toBeInTheDocument();
    expect(screen.getByLabelText('Import from website')).toBeInTheDocument();
    expect(screen.getByLabelText('Skip auto-import')).toBeInTheDocument();
  });

  it('calls autoImportProductFacts on submit and persists facts to scratch', async () => {
    const user = userEvent.setup();
    const { patchScratch, setStep } = makeWizardHook();
    const facts = {
      product_name: 'MyApp',
      value_prop: 'v',
      tariffs: [{ name: 'Starter', summary: 't' }],
      features: [{ name: 'Feat', summary: 'f' }],
    };

    vi.mocked(onboardingClientMock.autoImportProductFacts).mockResolvedValue(facts);

    render(
      <MemoryRouter>
        <Step2SiteRead />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('Homepage URL'), 'https://myapp.com');
    await user.click(screen.getByLabelText('Import from website'));

    await waitFor(() => {
      expect(onboardingClientMock.autoImportProductFacts).toHaveBeenCalledWith(
        'proj-1',
        'https://myapp.com',
      );
      expect(patchScratch).toHaveBeenCalledWith(expect.objectContaining({ productFacts: facts }));
      expect(setStep).toHaveBeenCalledWith(2);
    });
  });

  it('shows error message when auto-import fails', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    vi.mocked(onboardingClientMock.autoImportProductFacts).mockRejectedValue(
      new Error('Could not reach URL'),
    );

    render(
      <MemoryRouter>
        <Step2SiteRead />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('Homepage URL'), 'https://bad.com');
    await user.click(screen.getByLabelText('Import from website'));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Could not reach URL');
    });
  });

  it('skips auto-import and advances when skip button is clicked', async () => {
    const user = userEvent.setup();
    const { setStep } = makeWizardHook();

    render(
      <MemoryRouter>
        <Step2SiteRead />
      </MemoryRouter>,
    );

    await user.click(screen.getByLabelText('Skip auto-import'));

    expect(setStep).toHaveBeenCalledWith(2);
    expect(onboardingClientMock.autoImportProductFacts).not.toHaveBeenCalled();
  });
});
