/**
 * ScreenTrial unit tests.
 *
 * Asserts the trial From-address rendering on the shared parent domain.
 * Plus-slug addressing (feature 09's original design) was dropped: the
 * project_id metadata header already carries tenant attribution, and
 * `kaon+startclaw@…` looked noisy to founders.
 *
 * TZ=UTC enforced by vitest.setup.ts.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

// ── localStorage shim ────────────────────────────────────────────────────────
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

vi.mock('react-router', () => ({
  useNavigate: () => vi.fn(),
  // WizardBackLink uses <Link> for back-navigation to /onboarding/kb.
  // The mock renders a plain <a> so the assertion path doesn't care
  // about react-router internals.
  Link: ({ to, children, ...rest }: { to: string; children: React.ReactNode }) => (
    <a href={typeof to === 'string' ? to : '#'} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock('@/lib/use-wizard-state', () => ({
  useWizardState: () => ({
    setStep: vi.fn(),
    state: { scratch: {}, step: 6 },
  }),
}));

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:54676/api' }),
}));

// ScreenTrial reads `settings.fromLocalPart` on mount to display the real
// outbound From address in the celebration copy. Stub the client so the
// component falls back to its 'hello' default without hitting the network.
vi.mock('@/lib/settings-client', () => ({
  getSettings: vi.fn().mockResolvedValue({ fromLocalPart: 'hello' }),
  sendTestEmail: vi.fn().mockResolvedValue(undefined),
}));

const { ScreenTrial } = await import('./screen-trial');

describe('ScreenTrial', () => {
  beforeEach(() => {
    _localStorageMock.clear();
    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');
    vi.clearAllMocks();
  });

  it('renders the verified domain name in the description', () => {
    render(
      <ScreenTrial
        projectId="proj-1"
        projectName="StartClaw"
        domainName="startclaw.ai"
        onComplete={vi.fn()}
      />,
    );

    expect(screen.getByText(/hello@startclaw\.ai/)).toBeInTheDocument();
  });

  it('renders trial From address as <localPart>@<parent> on the shared parent (no plus-slug)', () => {
    render(
      <ScreenTrial
        projectId="proj-1"
        projectName="StartClaw"
        domainName="startclaw.ai"
        onComplete={vi.fn()}
      />,
    );

    // Plus-slug was dropped — the trial parent gets the bare local-part.
    expect(screen.getByText(/hello@send\.aifollowups\.kaonstudio\.uk/)).toBeInTheDocument();
  });

  it('renders the trial From address with the configured fromLocalPart (not hardcoded "hello")', async () => {
    // Override the default settings stub so getSettings reports a custom
    // prefix. The trial display must reflect what SendOrchestrator uses on
    // outbound mail — anything else is a display-vs-reality lie.
    const settingsClient = await import('@/lib/settings-client');
    vi.mocked(settingsClient.getSettings).mockResolvedValueOnce({
      fromLocalPart: 'aiagent',
    } as unknown as Awaited<ReturnType<typeof settingsClient.getSettings>>);

    render(
      <ScreenTrial
        projectId="proj-1"
        projectName="StartClaw"
        domainName="startclaw.ai"
        onComplete={vi.fn()}
      />,
    );

    // Real From in the celebration copy.
    await screen.findByText(/aiagent@startclaw\.ai/);
    // Trial-period address in the "Trial address retired" card — also the
    // configured prefix, no slug appended.
    expect(screen.getByText(/aiagent@send\.aifollowups\.kaonstudio\.uk/)).toBeInTheDocument();
  });

  it('uses the corrected past-tense copy in the "Trial address retired" card', () => {
    render(
      <ScreenTrial
        projectId="proj-1"
        projectName="StartClaw"
        domainName="startclaw.ai"
        onComplete={vi.fn()}
      />,
    );

    // Original copy "While your domain DKIM-verified, ... auto-routes back to us
    // now that your domain is verified." was both ungrammatical and
    // contradictory with the card's title. Assert the corrected wording.
    expect(screen.getByText(/While your domain was being DKIM-verified/)).toBeInTheDocument();
    expect(screen.getByText(/That trial address has now been retired/)).toBeInTheDocument();
  });

  it('does not embed the project name in the trial From address (slug was dropped)', () => {
    render(
      <ScreenTrial
        projectId="proj-1"
        projectName="My Awesome SaaS"
        domainName="myawesomesaas.com"
        onComplete={vi.fn()}
      />,
    );

    // No plus-addressed slug — the trial parent gets the bare local-part.
    expect(screen.getByText(/hello@send\.aifollowups\.kaonstudio\.uk/)).toBeInTheDocument();
    expect(screen.queryByText(/\+my-awesome-saas/)).not.toBeInTheDocument();
  });

  it('renders "Continue to next step" button', () => {
    render(
      <ScreenTrial
        projectId="proj-1"
        projectName="StartClaw"
        domainName="startclaw.ai"
        onComplete={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: /Continue to next step/i })).toBeInTheDocument();
  });
});
