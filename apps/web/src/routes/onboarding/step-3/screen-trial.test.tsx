/**
 * ScreenTrial unit tests.
 *
 * Asserts the new plus-addressed trial From-address pattern introduced in
 * feature 09 (parent-domain-sending).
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

  it('renders trial From address as hello+<slug>@<parent> (plus-addressing)', () => {
    render(
      <ScreenTrial
        projectId="proj-1"
        projectName="StartClaw"
        domainName="startclaw.ai"
        onComplete={vi.fn()}
      />,
    );

    // The trial address should use plus-addressing on the parent domain.
    expect(
      screen.getByText(/hello\+startclaw@send\.aifollowups\.kaonstudio\.uk/),
    ).toBeInTheDocument();
  });

  it('slugifies multi-word project names with hyphens', () => {
    render(
      <ScreenTrial
        projectId="proj-1"
        projectName="My Awesome SaaS"
        domainName="myawesomesaas.com"
        onComplete={vi.fn()}
      />,
    );

    expect(
      screen.getByText(/hello\+my-awesome-saas@send\.aifollowups\.kaonstudio\.uk/),
    ).toBeInTheDocument();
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
