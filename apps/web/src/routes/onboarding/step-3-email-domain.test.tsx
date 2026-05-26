import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import type { EmailDomain } from '@/lib/email-domain-client';
import { extractDefaultDomain } from './step-3-email-domain';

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

vi.mock('@/lib/email-domain-client', () => ({
  register: vi.fn(),
  get: vi.fn(),
  // revalidate() is called by the parent's mount-effect before the GET so a
  // founder who removed their DNS records gets routed back to the DNS screen.
  // The tests only care about post-revalidate state — default to a no-op so
  // the existing get() mock drives the assertions.
  revalidate: vi.fn().mockResolvedValue({ stillVerified: true }),
}));

vi.mock('@/lib/use-wizard-state', () => ({
  useWizardState: vi.fn(),
}));

vi.mock('@/lib/settings-client', () => ({
  // screen-domain + screen-trial both call getSettings on mount to pre-fill
  // the field and to read the actual sender prefix. Stub it so the components
  // fall back to their 'hello' defaults without hitting the network.
  getSettings: vi.fn().mockResolvedValue({ fromLocalPart: 'hello' }),
  sendTestEmail: vi.fn(),
  updateSettings: vi.fn(),
}));

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

// Mock clipboard
Object.defineProperty(globalThis, 'navigator', {
  value: { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } },
  writable: true,
  configurable: true,
});

const emailDomainClientMock = await import('@/lib/email-domain-client');
const useWizardStateMock = await import('@/lib/use-wizard-state');
const { Step3EmailDomain } = await import('./step-3-email-domain');

const REGISTERED_DOMAIN: EmailDomain = {
  id: 'domain-1',
  name: 'acme.io',
  dkimHost: 'pm._domainkey.acme.io',
  dkimTextValue: 'k=rsa; p=AAAA...',
  returnPathHost: 'pm-bounces.acme.io',
  returnPathCNAMEValue: 'pm.mtasv.net',
  dkimVerified: false,
  transientSendActive: true,
  status: 'pending_dns',
  recommendedDmarcTxt: 'v=DMARC1; p=quarantine; rua=mailto:dmarc@vibefollow.com',
};

function makeWizardHook() {
  const setStep = vi.fn();
  vi.mocked(useWizardStateMock.useWizardState).mockReturnValue({
    state: { highestStep: 5, scratch: {} },
    setStep,
    patchScratch: vi.fn(),
    reset: vi.fn(),
    refetch: vi.fn().mockResolvedValue(undefined),
    loading: false,
  });
  return { setStep };
}

describe('Step3EmailDomain', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');
    // Default: NO domain registered yet. Step3EmailDomain calls get(projectId)
    // on mount (R32 re-entry fix); when the result is null/undefined the
    // parent stays on the 'domain' input screen, which is the entry-state
    // most tests in this file exercise. Tests that need an existing-domain
    // setup (e.g. "fetches domain via GET when already registered") override
    // this mock per-test.
    vi.mocked(emailDomainClientMock.get).mockResolvedValue(null as unknown as never);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  it('starts on the domain screen', async () => {
    makeWizardHook();

    render(
      <MemoryRouter>
        <Step3EmailDomain />
      </MemoryRouter>,
    );

    // The wizard renders a skeleton until the mount-effect's revalidate+get
    // resolve. findBy* waits for the swap to the real screen.
    expect(await screen.findByLabelText('Sending domain')).toBeInTheDocument();
    // DNS records are not yet shown on the domain entry screen
    expect(screen.queryByText('pm._domainkey')).not.toBeInTheDocument();
  });

  it('advances to DNS screen after successful domain registration', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    vi.mocked(emailDomainClientMock.register).mockResolvedValue(REGISTERED_DOMAIN);

    render(
      <MemoryRouter>
        <Step3EmailDomain />
      </MemoryRouter>,
    );

    await user.type(await screen.findByLabelText('Sending domain'), 'acme.io');
    await user.click(screen.getByLabelText('Register domain and continue'));

    await waitFor(() => {
      // On the DNS screen, the DKIM host record is visible
      expect(screen.getByText('pm._domainkey')).toBeInTheDocument();
    });
  });

  it('shows inline validation error for invalid domain', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    render(
      <MemoryRouter>
        <Step3EmailDomain />
      </MemoryRouter>,
    );

    await user.type(await screen.findByLabelText('Sending domain'), 'not-a-domain');
    await user.click(screen.getByLabelText('Register domain and continue'));

    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(emailDomainClientMock.register).not.toHaveBeenCalled();
  });

  it('advances to trial screen when DNS poll returns verified', async () => {
    // Use fake timers for this polling test — waitFor uses real timers so we avoid it
    vi.useFakeTimers();

    makeWizardHook();

    vi.mocked(emailDomainClientMock.register).mockResolvedValue(REGISTERED_DOMAIN);
    // First get() call comes from the parent's mount-effect (before register
    // is clicked) — return null so the parent stays on the 'domain' screen.
    // All subsequent get() calls (the DNS screen's 30s poll) return verified,
    // which is what this test is actually checking.
    vi.mocked(emailDomainClientMock.get)
      .mockResolvedValueOnce(null as unknown as never)
      .mockResolvedValue({
        ...REGISTERED_DOMAIN,
        dkimVerified: true,
        status: 'verified',
      });

    const { fireEvent } = await import('@testing-library/react');

    render(
      <MemoryRouter>
        <Step3EmailDomain />
      </MemoryRouter>,
    );

    // The wizard renders a skeleton until the mount-effect's revalidate + get
    // chain resolves. Drain microtasks so the domain-entry form is in the DOM
    // before we type into it.
    await act(async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve();
    });

    // Submit via fireEvent (avoids pointer-delay issues with fake timers)
    const domainInput = screen.getByLabelText('Sending domain');
    const submitButton = screen.getByLabelText('Register domain and continue');
    fireEvent.change(domainInput, { target: { value: 'acme.io' } });
    fireEvent.click(submitButton);

    // Drain microtasks for register() to resolve + React to re-render to 'dns'
    await act(async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve();
    });

    // On the DNS screen, the DKIM host record is visible
    expect(screen.getByText('pm._domainkey')).toBeInTheDocument();

    // Trigger the 30s poll tick + drain microtasks for get() to resolve
    await act(async () => {
      vi.advanceTimersByTime(30_000);
      for (let i = 0; i < 20; i++) await Promise.resolve();
    });

    // The trial/verified screen shows "DNS verified" in the card
    expect(screen.getByText('DNS verified')).toBeInTheDocument();
  });

  it('fetches domain via GET on mount and advances directly to DNS when already registered', async () => {
    makeWizardHook();

    // R32-followup: Step3EmailDomain now calls get(projectId) on mount and,
    // if a domain row already exists, skips the input form entirely. This
    // unblocks founders re-entering the wizard via the WizardBackLink round
    // trip — they no longer have to retype the domain.
    vi.mocked(emailDomainClientMock.get).mockResolvedValue(REGISTERED_DOMAIN);

    render(
      <MemoryRouter>
        <Step3EmailDomain />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(emailDomainClientMock.get).toHaveBeenCalledWith('proj-1');
      // We land on the DNS screen — the dkim CNAME host is the canonical
      // marker that the dns sub-screen is rendered.
      expect(screen.getByText('pm._domainkey')).toBeInTheDocument();
    });
  });

  // ── Reply-to ────────────────────────────────────────────────────────────────
  // Optional field on the domain-entry screen; persists via updateSettings
  // alongside the sender prefix. Blank → backend falls back to the Postmark
  // inbound alias (REQ-072); a value here overrides that.

  it('renders the optional Reply-to field on the domain-entry screen', async () => {
    makeWizardHook();
    render(
      <MemoryRouter>
        <Step3EmailDomain />
      </MemoryRouter>,
    );
    expect(await screen.findByLabelText('Reply-to address')).toBeInTheDocument();
    expect(screen.getByText(/Leave blank to route replies through us/i)).toBeInTheDocument();
  });

  it('persists reply-to via updateSettings when submitted with a valid email', async () => {
    const user = userEvent.setup();
    makeWizardHook();
    vi.mocked(emailDomainClientMock.register).mockResolvedValue(REGISTERED_DOMAIN);
    const settingsClient = await import('@/lib/settings-client');
    vi.mocked(settingsClient.updateSettings).mockResolvedValue(
      undefined as unknown as Awaited<ReturnType<typeof settingsClient.updateSettings>>,
    );

    render(
      <MemoryRouter>
        <Step3EmailDomain />
      </MemoryRouter>,
    );

    await user.type(await screen.findByLabelText('Sending domain'), 'acme.io');
    await user.type(screen.getByLabelText('Reply-to address'), 'founder@acme.io');
    await user.click(screen.getByLabelText('Register domain and continue'));

    await waitFor(() => {
      expect(settingsClient.updateSettings).toHaveBeenCalledWith(
        'proj-1',
        expect.objectContaining({ replyTo: 'founder@acme.io' }),
      );
    });
  });

  it('shows an inline error and does NOT submit when reply-to is malformed', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    render(
      <MemoryRouter>
        <Step3EmailDomain />
      </MemoryRouter>,
    );

    await user.type(await screen.findByLabelText('Sending domain'), 'acme.io');
    await user.type(screen.getByLabelText('Reply-to address'), 'not-an-email');
    await user.click(screen.getByLabelText('Register domain and continue'));

    expect(screen.getByText(/Enter a valid email address/i)).toBeInTheDocument();
    expect(emailDomainClientMock.register).not.toHaveBeenCalled();
  });
});

describe('extractDefaultDomain (R33 prefill helper)', () => {
  it('returns the bare host from a https URL', () => {
    expect(extractDefaultDomain('https://acme.io')).toBe('acme.io');
    expect(extractDefaultDomain('https://acme.io/pricing')).toBe('acme.io');
  });

  it('handles a missing scheme by prepending https://', () => {
    expect(extractDefaultDomain('getvibeseo.com')).toBe('getvibeseo.com');
    expect(extractDefaultDomain('getvibeseo.com/about')).toBe('getvibeseo.com');
  });

  it('strips a leading www.', () => {
    expect(extractDefaultDomain('https://www.acme.io')).toBe('acme.io');
    expect(extractDefaultDomain('www.acme.io')).toBe('acme.io');
  });

  it('returns null for empty or undefined input', () => {
    expect(extractDefaultDomain(undefined)).toBeNull();
    expect(extractDefaultDomain('')).toBeNull();
    expect(extractDefaultDomain('   ')).toBeNull();
  });

  it('returns null for unparseable input', () => {
    expect(extractDefaultDomain('not a url at all !@#')).toBeNull();
  });
});
