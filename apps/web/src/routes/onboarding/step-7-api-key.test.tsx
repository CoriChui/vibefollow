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
  createApiKey: vi.fn(),
}));

vi.mock('@/lib/use-wizard-state', () => ({
  useWizardState: vi.fn(),
}));

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const onboardingClientMock = await import('@/lib/onboarding-client');
const useWizardStateMock = await import('@/lib/use-wizard-state');
const { Step7ApiKey } = await import('./step-7-api-key');

function makeWizardHook(apiKeyToken?: string) {
  const patchScratch = vi.fn();
  const setStep = vi.fn();
  vi.mocked(useWizardStateMock.useWizardState).mockReturnValue({
    state: { highestStep: 6, scratch: { apiKeyToken } },
    setStep,
    patchScratch,
    reset: vi.fn(),
  });
  return { patchScratch, setStep };
}

describe('Step7ApiKey', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');
    // Stub clipboard so the copy handler doesn't throw in jsdom
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', {
      ...globalThis.navigator,
      clipboard: { writeText },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    _localStorageMock.clear();
    vi.stubGlobal('localStorage', _localStorageMock);
  });

  it('auto-issues an API key when no token is in scratch', async () => {
    makeWizardHook(undefined);

    vi.mocked(onboardingClientMock.createApiKey).mockResolvedValue({
      id: 'key-1',
      projectId: 'proj-1',
      name: 'Default',
      prefix: 'arm_',
      plaintext: 'arm_supersecrettoken',
      last4: 'oken',
      status: 'active',
      createdAt: '2026-01-01T00:00:00Z',
    });

    render(
      <MemoryRouter>
        <Step7ApiKey />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(onboardingClientMock.createApiKey).toHaveBeenCalledWith('proj-1', 'Default');
    });
  });

  it('shows the token in a read-only input when token is in scratch', () => {
    makeWizardHook('arm_plaintext_token');
    vi.mocked(onboardingClientMock.createApiKey).mockResolvedValue({
      id: 'k',
      projectId: 'proj-1',
      name: 'D',
      prefix: 'arm_',
      plaintext: 'arm_plaintext_token',
      last4: 'oken',
      status: 'active',
      createdAt: '2026-01-01T00:00:00Z',
    });

    render(
      <MemoryRouter>
        <Step7ApiKey />
      </MemoryRouter>,
    );

    const tokenInput = screen.getByLabelText('API key token') as HTMLInputElement;
    expect(tokenInput.value).toBe('arm_plaintext_token');
    expect(tokenInput.readOnly).toBe(true);
  });

  it('shows "Copied!" text and allows confirm after Copy is clicked', async () => {
    const user = userEvent.setup();
    makeWizardHook('arm_copytoken');

    render(
      <MemoryRouter>
        <Step7ApiKey />
      </MemoryRouter>,
    );

    await user.click(screen.getByLabelText('Copy API key'));

    // After clicking Copy the button label changes to "Copied!" and the confirm button becomes enabled
    await waitFor(() => {
      expect(screen.getByText('Copied!')).toBeInTheDocument();
    });
    const confirmBtn = screen.getByLabelText('Confirm API key copied') as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(false);
  });

  it('confirm button is disabled until the token has been copied', () => {
    makeWizardHook('arm_confirmtoken');

    render(
      <MemoryRouter>
        <Step7ApiKey />
      </MemoryRouter>,
    );

    const confirmBtn = screen.getByLabelText('Confirm API key copied') as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);
  });

  it('wipes the token from scratch and advances when confirmed', async () => {
    const user = userEvent.setup();
    const { patchScratch, setStep } = makeWizardHook('arm_wipetoken');

    render(
      <MemoryRouter>
        <Step7ApiKey />
      </MemoryRouter>,
    );

    // First copy the token
    await user.click(screen.getByLabelText('Copy API key'));
    await waitFor(() => screen.getByText('Copied!'));

    // Then confirm
    await user.click(screen.getByLabelText('Confirm API key copied'));

    expect(patchScratch).toHaveBeenCalledWith({ apiKeyToken: undefined });
    expect(setStep).toHaveBeenCalledWith(7);
  });

  it('shows error when API key issuance fails', async () => {
    makeWizardHook(undefined);

    vi.mocked(onboardingClientMock.createApiKey).mockRejectedValue(
      new Error('Failed to issue key'),
    );

    render(
      <MemoryRouter>
        <Step7ApiKey />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Failed to issue key');
    });
  });
});
