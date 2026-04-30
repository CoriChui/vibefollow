import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import type { EmailDomain } from '@/lib/email-domain-client';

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
  sendTestEmail: vi.fn(),
}));

vi.mock('@/lib/email-domain-client', () => ({
  get: vi.fn(),
}));

vi.mock('@/lib/use-wizard-state', () => ({
  useWizardState: vi.fn(),
}));

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const settingsClientMock = await import('@/lib/settings-client');
const emailDomainClientMock = await import('@/lib/email-domain-client');
const useWizardStateMock = await import('@/lib/use-wizard-state');
const { Step8TestEmail } = await import('./step-8-test-email');

function makeWizardHook() {
  const setStep = vi.fn();
  vi.mocked(useWizardStateMock.useWizardState).mockReturnValue({
    state: { highestStep: 7, scratch: {} },
    setStep,
    patchScratch: vi.fn(),
    reset: vi.fn(),
  });
  return { setStep };
}

const BASE_DOMAIN: EmailDomain = {
  id: 'domain-1',
  name: 'acme.io',
  dkimHost: 'pm._domainkey.acme.io',
  dkimTextValue: 'k=rsa; p=AAAA...',
  returnPathHost: 'pm-bounces.acme.io',
  returnPathCNAMEValue: 'pm.mtasv.net',
  dkimVerified: false,
  transientSendActive: true,
  status: 'pending_dns',
  recommendedDmarcTxt: 'v=DMARC1; p=quarantine; rua=mailto:dmarc@aifollowups.com',
};

describe('Step8TestEmail', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');
    // Default: domain not yet registered
    vi.mocked(emailDomainClientMock.get).mockResolvedValue(null);
  });

  afterEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  it('renders the send test email button', () => {
    makeWizardHook();

    render(
      <MemoryRouter>
        <Step8TestEmail />
      </MemoryRouter>,
    );

    expect(screen.getByLabelText('Send test email')).toBeInTheDocument();
  });

  it('calls sendTestEmail with the active project ID', async () => {
    const user = userEvent.setup();
    const { setStep } = makeWizardHook();

    vi.mocked(settingsClientMock.sendTestEmail).mockResolvedValue(undefined);

    render(
      <MemoryRouter>
        <Step8TestEmail />
      </MemoryRouter>,
    );

    await user.click(screen.getByLabelText('Send test email'));

    await waitFor(() => {
      expect(settingsClientMock.sendTestEmail).toHaveBeenCalledWith('proj-1');
    });
    // setStep is NOT called on send (only on complete)
    expect(setStep).not.toHaveBeenCalled();
  });

  it('shows success message with verified domain copy when dkimVerified', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    vi.mocked(emailDomainClientMock.get).mockResolvedValue({
      ...BASE_DOMAIN,
      dkimVerified: true,
      status: 'verified',
    });
    vi.mocked(settingsClientMock.sendTestEmail).mockResolvedValue(undefined);

    render(
      <MemoryRouter>
        <Step8TestEmail />
      </MemoryRouter>,
    );

    await user.click(screen.getByLabelText('Send test email'));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        'Your domain is live — emails are now sending from hello@acme.io.',
      );
    });
  });

  it('shows trial success message when transientSendActive is true', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    vi.mocked(emailDomainClientMock.get).mockResolvedValue({
      ...BASE_DOMAIN,
      dkimVerified: false,
      transientSendActive: true,
    });
    vi.mocked(settingsClientMock.sendTestEmail).mockResolvedValue(undefined);

    render(
      <MemoryRouter>
        <Step8TestEmail />
      </MemoryRouter>,
    );

    await user.click(screen.getByLabelText('Send test email'));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        'Test sent via the trial subdomain. Once your DNS verifies, real sends will use your domain.',
      );
    });
  });

  it('shows generic success message when no domain is available', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    vi.mocked(emailDomainClientMock.get).mockResolvedValue(null);
    vi.mocked(settingsClientMock.sendTestEmail).mockResolvedValue(undefined);

    render(
      <MemoryRouter>
        <Step8TestEmail />
      </MemoryRouter>,
    );

    await user.click(screen.getByLabelText('Send test email'));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Test email sent successfully.');
    });
  });

  it('sets activeProjectId in localStorage on success', async () => {
    const user = userEvent.setup();
    const { setStep } = makeWizardHook();

    vi.mocked(settingsClientMock.sendTestEmail).mockResolvedValue(undefined);

    render(
      <MemoryRouter>
        <Step8TestEmail />
      </MemoryRouter>,
    );

    // Click complete (skip button)
    await user.click(screen.getByLabelText('Skip test email and go to dashboard'));

    expect(_localStorageMock.getItem('arm.activeProjectId')).toBe('proj-1');
    expect(setStep).toHaveBeenCalledWith(8);
  });

  it('shows error when sendTestEmail fails', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    vi.mocked(settingsClientMock.sendTestEmail).mockRejectedValue(new Error('Domain not active'));

    render(
      <MemoryRouter>
        <Step8TestEmail />
      </MemoryRouter>,
    );

    await user.click(screen.getByLabelText('Send test email'));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Domain not active');
    });
  });

  it('provides a skip button that goes to dashboard without sending email', async () => {
    const user = userEvent.setup();
    const { setStep } = makeWizardHook();

    render(
      <MemoryRouter>
        <Step8TestEmail />
      </MemoryRouter>,
    );

    await user.click(screen.getByLabelText('Skip test email and go to dashboard'));

    expect(settingsClientMock.sendTestEmail).not.toHaveBeenCalled();
    expect(setStep).toHaveBeenCalledWith(8);
  });
});
