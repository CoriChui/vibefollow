import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

vi.mock('@/lib/email-domain-client', () => ({
  get: vi.fn(),
}));

vi.mock('@/lib/settings-client', () => ({
  getSettings: vi.fn().mockResolvedValue({ fromLocalPart: 'hello' }),
  sendTestEmail: vi.fn(),
  updateSettings: vi.fn(),
}));

// WizardBackLink uses <Link> from react-router. The test renders ScreenDns
// without a router context, so Link's useContext(RouterContext) is null
// and throws. A no-op <a> stub renders the affordance harmlessly.
vi.mock('react-router', () => ({
  Link: ({ to, children, ...rest }: { to: string; children: React.ReactNode }) => (
    <a href={typeof to === 'string' ? to : '#'} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:54676/api' }),
}));

// Clipboard mock — defined once, re-applied in beforeEach
const clipboardWriteText = vi.fn();

const emailDomainClientMock = await import('@/lib/email-domain-client');
const settingsClientMock = await import('@/lib/settings-client');
const { ScreenDns } = await import('./screen-dns');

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
  recommendedDmarcTxt: 'v=DMARC1; p=quarantine; rua=mailto:dmarc@vibefollow.com',
};

describe('ScreenDns', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');
    clipboardWriteText.mockResolvedValue(undefined);
    // Re-apply clipboard mock before each test — it may be reset between files
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: { writeText: clipboardWriteText },
      configurable: true,
      writable: true,
    });
    // Default: poll returns no change (pending_dns)
    vi.mocked(emailDomainClientMock.get).mockResolvedValue(BASE_DOMAIN);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('renders DNS records with DKIM host and Return-Path host values', async () => {
    const user = userEvent.setup();
    const onVerified = vi.fn();
    const onLater = vi.fn();

    render(
      <ScreenDns
        projectId="proj-1"
        domain={BASE_DOMAIN}
        onVerified={onVerified}
        onLater={onLater}
      />,
    );

    // The DnsRow components now strip the parent zone — the user sees
    // just the relative prefix (e.g. `pm._domainkey`) so modern DNS UIs
    // that auto-append the zone don't end up with the doubled-suffix
    // gotcha. The full FQDN remains accessible via the row's aria-label.
    expect(screen.getByText('pm._domainkey')).toBeInTheDocument();
    expect(screen.getByText('pm-bounces')).toBeInTheDocument();

    // DMARC is collapsed initially — its record should not be visible
    expect(
      screen.queryByText('v=DMARC1; p=quarantine; rua=mailto:dmarc@vibefollow.com'),
    ).not.toBeInTheDocument();

    // Reveal DMARC via disclosure button
    await user.click(screen.getByLabelText('Show optional DMARC record'));
    expect(
      screen.getByText('v=DMARC1; p=quarantine; rua=mailto:dmarc@vibefollow.com'),
    ).toBeInTheDocument();
  });

  it('shows "Waiting for DNS to propagate" when not yet verified', () => {
    const onVerified = vi.fn();
    const onLater = vi.fn();

    render(
      <ScreenDns
        projectId="proj-1"
        domain={BASE_DOMAIN}
        onVerified={onVerified}
        onLater={onLater}
      />,
    );

    const statusEls = screen.getAllByRole('status');
    const waitingEl = statusEls.find((el) => el.textContent?.includes('Waiting for DNS'));
    expect(waitingEl).toBeTruthy();
  });

  it('calls onVerified immediately when domain is already verified on mount', () => {
    const onVerified = vi.fn();
    const onLater = vi.fn();

    const verifiedDomain: EmailDomain = { ...BASE_DOMAIN, dkimVerified: true, status: 'verified' };

    render(
      <ScreenDns
        projectId="proj-1"
        domain={verifiedDomain}
        onVerified={onVerified}
        onLater={onLater}
      />,
    );

    expect(onVerified).toHaveBeenCalledOnce();
  });

  it('polls every 30s and calls onVerified when verified', async () => {
    // Fake timers only for this polling test
    vi.useFakeTimers();

    const onVerified = vi.fn();
    const onLater = vi.fn();

    vi.mocked(emailDomainClientMock.get).mockResolvedValue({
      ...BASE_DOMAIN,
      dkimVerified: true,
      status: 'verified',
    });

    render(
      <ScreenDns
        projectId="proj-1"
        domain={BASE_DOMAIN}
        onVerified={onVerified}
        onLater={onLater}
      />,
    );

    // Advance by 30 seconds to trigger first poll
    await act(async () => {
      vi.advanceTimersByTime(30_000);
      // Drain microtasks so the resolved promise updates state
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });

    expect(emailDomainClientMock.get).toHaveBeenCalledWith('proj-1');
    expect(onVerified).toHaveBeenCalled();
  });

  it('calls onLater when the "come back later" affordance is clicked', async () => {
    const user = userEvent.setup();
    const onVerified = vi.fn();
    const onLater = vi.fn();

    render(
      <ScreenDns
        projectId="proj-1"
        domain={BASE_DOMAIN}
        onVerified={onVerified}
        onLater={onLater}
      />,
    );

    await user.click(screen.getByLabelText('Come back to DNS verification later'));
    expect(onLater).toHaveBeenCalled();
  });

  it('copy button writes to clipboard when clicked', async () => {
    const onVerified = vi.fn();
    const onLater = vi.fn();
    const { fireEvent } = await import('@testing-library/react');

    render(
      <ScreenDns
        projectId="proj-1"
        domain={BASE_DOMAIN}
        onVerified={onVerified}
        onLater={onLater}
      />,
    );

    // DnsRow renders click-to-copy spans labelled by their aria-label
    // (e.g. "Copy hostname pm._domainkey", "Copy value"); click the first
    // hostname-copy affordance.
    const copyButtons = screen.getAllByRole('button', { name: /^Copy hostname/i });
    fireEvent.click(copyButtons[0]);

    // Clipboard writeText returns a promise; wait for the click handler to invoke it
    await act(async () => {
      await Promise.resolve();
    });

    expect(clipboardWriteText).toHaveBeenCalled();
  });

  it('shows trial test-send button when not verified AND transient_send_active', () => {
    const onVerified = vi.fn();
    const onLater = vi.fn();

    render(
      <ScreenDns
        projectId="proj-1"
        domain={BASE_DOMAIN}
        onVerified={onVerified}
        onLater={onLater}
      />,
    );

    expect(screen.getByLabelText('Send a trial test email')).toBeInTheDocument();
    expect(screen.getByText(/See it work before touching DNS/)).toBeInTheDocument();
  });

  it('hides trial test-send UI when transient_send_active is false', () => {
    const onVerified = vi.fn();
    const onLater = vi.fn();

    const verifiedDomain: EmailDomain = {
      ...BASE_DOMAIN,
      dkimVerified: true,
      transientSendActive: false,
      status: 'verified',
    };

    render(
      <ScreenDns
        projectId="proj-1"
        domain={verifiedDomain}
        onVerified={onVerified}
        onLater={onLater}
      />,
    );

    expect(screen.queryByLabelText('Send a trial test email')).not.toBeInTheDocument();
  });

  it('clicking trial test-send calls sendTestEmail and shows success', async () => {
    vi.mocked(settingsClientMock.sendTestEmail).mockResolvedValue(undefined);
    const user = userEvent.setup();
    const onVerified = vi.fn();
    const onLater = vi.fn();

    render(
      <ScreenDns
        projectId="proj-1"
        domain={BASE_DOMAIN}
        onVerified={onVerified}
        onLater={onLater}
      />,
    );

    await user.click(screen.getByLabelText('Send a trial test email'));

    expect(settingsClientMock.sendTestEmail).toHaveBeenCalledWith('proj-1');
    // Button label flips to "Sent — check your inbox" on success
    expect(screen.getByText(/Sent — check your inbox/)).toBeInTheDocument();
  });

  it('shows verification_failed amber banner when status is verification_failed', () => {
    const onVerified = vi.fn();
    const onLater = vi.fn();
    const failedDomain: EmailDomain = { ...BASE_DOMAIN, status: 'verification_failed' };

    render(
      <ScreenDns
        projectId="proj-1"
        domain={failedDomain}
        onVerified={onVerified}
        onLater={onLater}
      />,
    );

    expect(screen.getByText(/Verification taking longer than expected/)).toBeInTheDocument();
  });
});
