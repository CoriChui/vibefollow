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

vi.mock('@/lib/settings-client', () => ({
  updateSettings: vi.fn(),
}));

vi.mock('@/lib/use-wizard-state', () => ({
  useWizardState: vi.fn(),
}));

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const settingsClientMock = await import('@/lib/settings-client');
const useWizardStateMock = await import('@/lib/use-wizard-state');
const { Step6EmailSmtp } = await import('./step-6-email-smtp');

function makeWizardHook() {
  const setStep = vi.fn();
  vi.mocked(useWizardStateMock.useWizardState).mockReturnValue({
    state: { highestStep: 5, scratch: {} },
    setStep,
    patchScratch: vi.fn(),
    reset: vi.fn(),
  });
  return { setStep };
}

const mockSettings = {
  frequencyPreset: 'balanced' as const,
  deadlineHours: 3,
  quietHoursStart: 22,
  quietHoursEnd: 8,
  autoSendEnabled: true,
  fromAddress: null,
  replyTo: null,
  smtpConfigured: false,
};

describe('Step6EmailSmtp', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');
  });

  afterEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  it('renders email address and SMTP fields', () => {
    makeWizardHook();

    render(
      <MemoryRouter>
        <Step6EmailSmtp />
      </MemoryRouter>,
    );

    expect(screen.getByLabelText('From address')).toBeInTheDocument();
    expect(screen.getByLabelText('Reply-to address')).toBeInTheDocument();
    expect(screen.getByLabelText('SMTP host')).toBeInTheDocument();
    expect(screen.getByLabelText('SMTP password')).toBeInTheDocument();
  });

  it('SMTP password field is type="password"', () => {
    makeWizardHook();

    render(
      <MemoryRouter>
        <Step6EmailSmtp />
      </MemoryRouter>,
    );

    const passInput = screen.getByLabelText('SMTP password') as HTMLInputElement;
    expect(passInput.type).toBe('password');
  });

  it('calls updateSettings with from/reply-to on submit', async () => {
    const user = userEvent.setup();
    const { setStep } = makeWizardHook();

    vi.mocked(settingsClientMock.updateSettings).mockResolvedValue(mockSettings);

    render(
      <MemoryRouter>
        <Step6EmailSmtp />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('From address'), 'hello@myapp.com');
    await user.click(screen.getByLabelText('Save email settings and continue'));

    await waitFor(() => {
      expect(settingsClientMock.updateSettings).toHaveBeenCalledWith(
        'proj-1',
        expect.objectContaining({ fromAddress: 'hello@myapp.com' }),
      );
      expect(setStep).toHaveBeenCalledWith(6);
    });
  });

  it('includes smtp object when SMTP host is filled', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    vi.mocked(settingsClientMock.updateSettings).mockResolvedValue(mockSettings);

    render(
      <MemoryRouter>
        <Step6EmailSmtp />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('SMTP host'), 'smtp.mailgun.org');
    await user.type(screen.getByLabelText('SMTP username'), 'apikey');
    await user.type(screen.getByLabelText('SMTP password'), 's3cret');
    await user.click(screen.getByLabelText('Save email settings and continue'));

    await waitFor(() => {
      expect(settingsClientMock.updateSettings).toHaveBeenCalledWith(
        'proj-1',
        expect.objectContaining({
          smtp: expect.objectContaining({ host: 'smtp.mailgun.org' }),
        }),
      );
    });
  });

  it('clears SMTP password after successful submission', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    vi.mocked(settingsClientMock.updateSettings).mockResolvedValue(mockSettings);

    render(
      <MemoryRouter>
        <Step6EmailSmtp />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('SMTP host'), 'smtp.test.com');
    await user.type(screen.getByLabelText('SMTP password'), 'mypassword');
    await user.click(screen.getByLabelText('Save email settings and continue'));

    await waitFor(() => {
      const passInput = screen.getByLabelText('SMTP password') as HTMLInputElement;
      expect(passInput.value).toBe('');
    });
  });

  it('clears SMTP password even when submission fails', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    vi.mocked(settingsClientMock.updateSettings).mockRejectedValue(new Error('SMTP error'));

    render(
      <MemoryRouter>
        <Step6EmailSmtp />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('SMTP host'), 'smtp.test.com');
    await user.type(screen.getByLabelText('SMTP password'), 'mypassword');
    await user.click(screen.getByLabelText('Save email settings and continue'));

    await waitFor(() => {
      const passInput = screen.getByLabelText('SMTP password') as HTMLInputElement;
      expect(passInput.value).toBe('');
    });
  });

  it('shows error when updateSettings fails', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    vi.mocked(settingsClientMock.updateSettings).mockRejectedValue(new Error('SMTP failed'));

    render(
      <MemoryRouter>
        <Step6EmailSmtp />
      </MemoryRouter>,
    );

    await user.click(screen.getByLabelText('Save email settings and continue'));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('SMTP failed');
    });
  });
});
