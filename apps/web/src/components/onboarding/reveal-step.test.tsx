import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

const mockNavigate = vi.fn();
vi.mock('react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router')>();
  return { ...actual, useNavigate: () => mockNavigate };
});

// ---------------------------------------------------------------------------
// Mutable import-status backing — mutated per-test, read lazily at render.
// ---------------------------------------------------------------------------
let mockImportStatus: { data?: { status: string; errorMessage?: string } } = {
  data: { status: 'ready' },
};
vi.mock('@/lib/hooks/import-status', () => ({
  useImportStatus: () => mockImportStatus,
}));

// Wizard scratch backing (re-introduced for state.scratch.homepageUrl read).
const mockSetStep = vi.fn();
vi.mock('@/lib/use-wizard-state', () => ({
  useWizardState: () => ({
    state: { highestStep: 2, scratch: { homepageUrl: 'https://acme.io' } },
    setStep: mockSetStep,
  }),
}));

// Brand-profile poll — default: no profile yet (null active)
vi.mock('@/lib/hooks/brand-profile-once', () => ({
  useBrandProfileOnce: () => ({ data: { active: null, history: [] } }),
}));

// Product-facts poll — default: no facts yet (null)
vi.mock('@/lib/hooks/product-facts-once', () => ({
  useProductFactsOnce: () => ({ data: null }),
}));

// Default mock — data present with all three moments
vi.mock('@/lib/hooks/starter-emails', () => ({
  useStarterEmails: () => ({
    data: [
      {
        id: '1',
        moment: 'welcome',
        status: 'ready',
        subjectSamples: ['W'],
        html: '<p>w</p>',
        text: 'w',
        isFallback: false,
      },
      {
        id: '2',
        moment: 'onboarding_stall',
        status: 'pending',
        subjectSamples: [],
        html: '',
        text: '',
        isFallback: false,
      },
      {
        id: '3',
        moment: 'trial_expiring',
        status: 'ready',
        subjectSamples: ['T'],
        html: '<p>t</p>',
        text: 't',
        isFallback: true,
      },
    ],
  }),
  useSendStarterSample: () => ({
    mutate: vi.fn(),
    isPending: false,
    isError: false,
    variables: undefined,
  }),
}));

vi.mock('@/routes/onboarding/_wizard-shell', () => ({
  StepDots: ({ current, total }: { current: number; total: number }) => (
    <div data-testid="step-dots" data-current={current} data-total={total} />
  ),
  WizardBackLink: ({ to, label }: { to: string; label?: string }) => (
    <a href={to} aria-label={`Back to ${label}`}>
      ← {label}
    </a>
  ),
}));

// ── Settings hooks + client (mailing address prefill) ────────────────────────
const mockUpdateSettingsMutate = vi.fn();
vi.mock('@/lib/hooks/settings', () => ({
  useSettings: () => ({ data: { mailingAddress: null } }),
  useUpdateSettings: () => ({ mutate: mockUpdateSettingsMutate }),
}));

vi.mock('@/lib/settings-client', () => ({
  getFooterSuggestions: vi.fn().mockResolvedValue({
    mailingAddress: null,
    brandLogoUrl: null,
    brandTagline: null,
    brandSocials: {},
  }),
}));

import { RevealStep } from './reveal-step';
import { getFooterSuggestions } from '@/lib/settings-client';

// ---------------------------------------------------------------------------
// Core spotlight tests (rows exist → normal spotlight regardless of status)
// ---------------------------------------------------------------------------
describe('RevealStep', () => {
  beforeEach(() => {
    mockImportStatus = { data: { status: 'ready' } };
    mockNavigate.mockReset();
    mockSetStep.mockReset();
    mockUpdateSettingsMutate.mockReset();
  });

  it('renders three moment tabs and a continue action', () => {
    render(
      <MemoryRouter>
        <RevealStep projectId="p1" />
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: /when someone signs up/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /stuck in onboarding/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /trial ending/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /go to your dashboard/i })).toBeInTheDocument();
  });

  it('auto-selects the first ready moment and shows its email in the pane', () => {
    render(
      <MemoryRouter>
        <RevealStep projectId="p1" />
      </MemoryRouter>,
    );
    // welcome is first in MOMENT_ORDER and ready → its subject is in the pane
    expect(screen.getByText('W')).toBeInTheDocument();
    expect(screen.getByTitle(/email preview/i).getAttribute('srcdoc')).toContain('w');
    expect(screen.getByRole('button', { name: /when someone signs up/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('pins a manually selected tab even while it is still writing', () => {
    render(
      <MemoryRouter>
        <RevealStep projectId="p1" />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: /stuck in onboarding/i }));
    // pending moment selected → BuildFeed shown in pending pane, even though welcome is ready
    // importStatus is 'ready' so reading line shows as done ("Read acme.io")
    expect(screen.getByText(/read acme\.io/i)).toBeInTheDocument();
    expect(screen.queryByTitle(/email preview/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /stuck in onboarding/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('has a back link to the project step', () => {
    render(
      <MemoryRouter>
        <RevealStep projectId="p1" />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: /back to project/i })).toHaveAttribute(
      'href',
      '/onboarding/project',
    );
  });

  it('shows the StepDots indicator at step 2 of 2 (two-step wizard)', () => {
    render(
      <MemoryRouter>
        <RevealStep projectId="p1" />
      </MemoryRouter>,
    );
    const dots = screen.getByTestId('step-dots');
    expect(dots).toBeInTheDocument();
    expect(dots).toHaveAttribute('data-current', '2');
    expect(dots).toHaveAttribute('data-total', '2');
  });

  it('Continue button advances wizard step to 2 and navigates to dashboard', () => {
    render(
      <MemoryRouter>
        <RevealStep projectId="p1" />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: /go to your dashboard/i }));
    expect(mockSetStep).toHaveBeenCalledWith(2);
    expect(mockNavigate).toHaveBeenCalledWith('/projects/dashboard');
  });
});

// ---------------------------------------------------------------------------
// Skeleton / loading state (hook data undefined → treat as in-flight, not failed)
// ---------------------------------------------------------------------------
describe('RevealStep — skeleton placeholders (Fix B)', () => {
  it('renders tabs plus a single writing pane when data is undefined', async () => {
    vi.resetModules();
    vi.doMock('@/lib/hooks/import-status', () => ({
      useImportStatus: () => ({ data: undefined }),
    }));
    vi.doMock('@/lib/hooks/starter-emails', () => ({
      useStarterEmails: () => ({ data: undefined }),
      useSendStarterSample: () => ({
        mutate: vi.fn(),
        isPending: false,
        isError: false,
        variables: undefined,
      }),
    }));
    vi.doMock('@/lib/use-wizard-state', () => ({
      useWizardState: () => ({
        state: { highestStep: 2, scratch: { homepageUrl: 'https://acme.io' } },
        setStep: vi.fn(),
      }),
    }));
    vi.doMock('@/lib/hooks/brand-profile-once', () => ({
      useBrandProfileOnce: () => ({ data: { active: null, history: [] } }),
    }));
    vi.doMock('@/lib/hooks/product-facts-once', () => ({
      useProductFactsOnce: () => ({ data: null }),
    }));
    vi.doMock('@/routes/onboarding/_wizard-shell', () => ({
      StepDots: () => null,
      WizardBackLink: () => null,
    }));
    vi.doMock('@/lib/hooks/settings', () => ({
      useSettings: () => ({ data: { mailingAddress: null } }),
      useUpdateSettings: () => ({ mutate: vi.fn() }),
    }));
    vi.doMock('@/lib/settings-client', () => ({
      getFooterSuggestions: vi.fn().mockResolvedValue({
        mailingAddress: null,
        brandLogoUrl: null,
        brandTagline: null,
        brandSocials: {},
      }),
    }));

    const { RevealStep: RS } = await import('./reveal-step');
    const { screen: s, render: r } = await import('@testing-library/react');
    r(
      <MemoryRouter>
        <RS projectId="p1" />
      </MemoryRouter>,
    );
    // All three moment tabs render even with no data
    expect(s.getByRole('button', { name: /when someone signs up/i })).toBeInTheDocument();
    expect(s.getByRole('button', { name: /stuck in onboarding/i })).toBeInTheDocument();
    expect(s.getByRole('button', { name: /trial ending/i })).toBeInTheDocument();
    // One reading pane in writing state (spotlight shows a single email at a time)
    // hook data undefined → treated as queued/in-flight → BuildFeed shows reading line
    expect(s.getAllByText(/reading acme\.io/i)).toHaveLength(1);
    // Must NOT show empty state
    expect(s.queryByText(/previews aren't ready yet/i)).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Send error (Fix C)
// ---------------------------------------------------------------------------
describe('RevealStep — send error (Fix C)', () => {
  it('shows error message when send mutation errors', async () => {
    vi.resetModules();
    vi.doMock('@/lib/hooks/import-status', () => ({
      useImportStatus: () => ({ data: { status: 'ready' } }),
    }));
    vi.doMock('@/lib/hooks/starter-emails', () => ({
      useStarterEmails: () => ({ data: [] }),
      useSendStarterSample: () => ({
        mutate: vi.fn(),
        isPending: false,
        isError: true,
        variables: undefined,
      }),
    }));
    vi.doMock('@/lib/use-wizard-state', () => ({
      useWizardState: () => ({
        state: { highestStep: 2, scratch: { homepageUrl: 'https://acme.io' } },
        setStep: vi.fn(),
      }),
    }));
    vi.doMock('@/lib/hooks/brand-profile-once', () => ({
      useBrandProfileOnce: () => ({ data: { active: null, history: [] } }),
    }));
    vi.doMock('@/lib/hooks/product-facts-once', () => ({
      useProductFactsOnce: () => ({ data: null }),
    }));
    vi.doMock('@/routes/onboarding/_wizard-shell', () => ({
      StepDots: () => null,
      WizardBackLink: () => null,
    }));
    vi.doMock('@/lib/hooks/settings', () => ({
      useSettings: () => ({ data: { mailingAddress: null } }),
      useUpdateSettings: () => ({ mutate: vi.fn() }),
    }));
    vi.doMock('@/lib/settings-client', () => ({
      getFooterSuggestions: vi.fn().mockResolvedValue({
        mailingAddress: null,
        brandLogoUrl: null,
        brandTagline: null,
        brandSocials: {},
      }),
    }));

    const { RevealStep: RS } = await import('./reveal-step');
    const { screen: s, render: r } = await import('@testing-library/react');
    r(
      <MemoryRouter>
        <RS projectId="p1" />
      </MemoryRouter>,
    );
    expect(s.getByText(/couldn't send/i)).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Five gating states — NO starter-email rows
// ---------------------------------------------------------------------------
describe('RevealStep — five gating states (no rows)', () => {
  // State 1: running → BuildFeed in pane, no empty state
  it('status running → pane shows BuildFeed in-flight lines, no empty state', async () => {
    vi.resetModules();
    vi.doMock('@/lib/hooks/import-status', () => ({
      useImportStatus: () => ({ data: { status: 'running' } }),
    }));
    vi.doMock('@/lib/hooks/starter-emails', () => ({
      useStarterEmails: () => ({ data: [] }),
      useSendStarterSample: () => ({
        mutate: vi.fn(),
        isPending: false,
        isError: false,
        variables: undefined,
      }),
    }));
    vi.doMock('@/lib/use-wizard-state', () => ({
      useWizardState: () => ({
        state: { highestStep: 2, scratch: { homepageUrl: 'https://acme.io' } },
        setStep: vi.fn(),
      }),
    }));
    vi.doMock('@/lib/hooks/brand-profile-once', () => ({
      useBrandProfileOnce: () => ({ data: { active: null, history: [] } }),
    }));
    vi.doMock('@/lib/hooks/product-facts-once', () => ({
      useProductFactsOnce: () => ({ data: null }),
    }));
    vi.doMock('@/routes/onboarding/_wizard-shell', () => ({
      StepDots: () => null,
      WizardBackLink: () => null,
    }));
    vi.doMock('@/lib/hooks/settings', () => ({
      useSettings: () => ({ data: { mailingAddress: null } }),
      useUpdateSettings: () => ({ mutate: vi.fn() }),
    }));
    vi.doMock('@/lib/settings-client', () => ({
      getFooterSuggestions: vi.fn().mockResolvedValue({
        mailingAddress: null,
        brandLogoUrl: null,
        brandTagline: null,
        brandSocials: {},
      }),
    }));

    const { RevealStep: RS } = await import('./reveal-step');
    const { screen: s, render: r } = await import('@testing-library/react');
    r(
      <MemoryRouter>
        <RS projectId="p1" />
      </MemoryRouter>,
    );
    // BuildFeed shows reading line in-flight (not empty-state)
    expect(s.getByText(/reading acme\.io/i)).toBeInTheDocument();
    expect(s.queryByText(/previews aren't ready yet/i)).not.toBeInTheDocument();
    // No legacy pulse text
    expect(s.queryByText(/writing your email/i)).not.toBeInTheDocument();
  });

  // State 1b: queued → same in-flight pane as running (pins the queued branch)
  it('status queued → pane shows BuildFeed in-flight lines, no empty state', async () => {
    vi.resetModules();
    vi.doMock('@/lib/hooks/import-status', () => ({
      useImportStatus: () => ({ data: { status: 'queued' } }),
    }));
    vi.doMock('@/lib/hooks/starter-emails', () => ({
      useStarterEmails: () => ({ data: [] }),
      useSendStarterSample: () => ({
        mutate: vi.fn(),
        isPending: false,
        isError: false,
        variables: undefined,
      }),
    }));
    vi.doMock('@/lib/use-wizard-state', () => ({
      useWizardState: () => ({
        state: { highestStep: 2, scratch: { homepageUrl: 'https://acme.io' } },
        setStep: vi.fn(),
      }),
    }));
    vi.doMock('@/lib/hooks/brand-profile-once', () => ({
      useBrandProfileOnce: () => ({ data: { active: null, history: [] } }),
    }));
    vi.doMock('@/lib/hooks/product-facts-once', () => ({
      useProductFactsOnce: () => ({ data: null }),
    }));
    vi.doMock('@/routes/onboarding/_wizard-shell', () => ({
      StepDots: () => null,
      WizardBackLink: () => null,
    }));
    vi.doMock('@/lib/hooks/settings', () => ({
      useSettings: () => ({ data: { mailingAddress: null } }),
      useUpdateSettings: () => ({ mutate: vi.fn() }),
    }));
    vi.doMock('@/lib/settings-client', () => ({
      getFooterSuggestions: vi.fn().mockResolvedValue({
        mailingAddress: null,
        brandLogoUrl: null,
        brandTagline: null,
        brandSocials: {},
      }),
    }));

    const { RevealStep: RS } = await import('./reveal-step');
    const { screen: s, render: r } = await import('@testing-library/react');
    r(
      <MemoryRouter>
        <RS projectId="p1" />
      </MemoryRouter>,
    );
    // BuildFeed shows reading line in-flight (not empty-state)
    expect(s.getByText(/reading acme\.io/i)).toBeInTheDocument();
    expect(s.queryByText(/previews aren't ready yet/i)).not.toBeInTheDocument();
    // No legacy pulse text
    expect(s.queryByText(/writing your email/i)).not.toBeInTheDocument();
  });

  // State 2: ready (warm-up gap) → BuildFeed in pane, reading line done, no empty state
  it('status ready with no rows → pane shows BuildFeed with reading done, no empty state', async () => {
    vi.resetModules();
    vi.doMock('@/lib/hooks/import-status', () => ({
      useImportStatus: () => ({ data: { status: 'ready' } }),
    }));
    vi.doMock('@/lib/hooks/starter-emails', () => ({
      useStarterEmails: () => ({ data: [] }),
      useSendStarterSample: () => ({
        mutate: vi.fn(),
        isPending: false,
        isError: false,
        variables: undefined,
      }),
    }));
    vi.doMock('@/lib/use-wizard-state', () => ({
      useWizardState: () => ({
        state: { highestStep: 2, scratch: { homepageUrl: 'https://acme.io' } },
        setStep: vi.fn(),
      }),
    }));
    vi.doMock('@/lib/hooks/brand-profile-once', () => ({
      useBrandProfileOnce: () => ({ data: { active: null, history: [] } }),
    }));
    vi.doMock('@/lib/hooks/product-facts-once', () => ({
      useProductFactsOnce: () => ({ data: null }),
    }));
    vi.doMock('@/routes/onboarding/_wizard-shell', () => ({
      StepDots: () => null,
      WizardBackLink: () => null,
    }));
    vi.doMock('@/lib/hooks/settings', () => ({
      useSettings: () => ({ data: { mailingAddress: null } }),
      useUpdateSettings: () => ({ mutate: vi.fn() }),
    }));
    vi.doMock('@/lib/settings-client', () => ({
      getFooterSuggestions: vi.fn().mockResolvedValue({
        mailingAddress: null,
        brandLogoUrl: null,
        brandTagline: null,
        brandSocials: {},
      }),
    }));

    const { RevealStep: RS } = await import('./reveal-step');
    const { screen: s, render: r } = await import('@testing-library/react');
    r(
      <MemoryRouter>
        <RS projectId="p1" />
      </MemoryRouter>,
    );
    // BuildFeed replaces the pulse; reading line is now "Read acme.io" (done)
    expect(s.getByText(/read acme\.io/i)).toBeInTheDocument();
    expect(s.queryByText(/previews aren't ready yet/i)).not.toBeInTheDocument();
    // No legacy pulse text
    expect(s.queryByText(/writing your email/i)).not.toBeInTheDocument();
  });

  // State 3: failed + errorMessage → "couldn't read your site" empty state with message
  it('status failed + errorMessage → empty state with error message; Continue present', async () => {
    vi.resetModules();
    vi.doMock('@/lib/hooks/import-status', () => ({
      useImportStatus: () => ({
        data: { status: 'failed', errorMessage: 'URL returned HTTP 404' },
      }),
    }));
    vi.doMock('@/lib/hooks/starter-emails', () => ({
      useStarterEmails: () => ({ data: [] }),
      useSendStarterSample: () => ({
        mutate: vi.fn(),
        isPending: false,
        isError: false,
        variables: undefined,
      }),
    }));
    vi.doMock('@/lib/use-wizard-state', () => ({
      useWizardState: () => ({
        state: { highestStep: 2, scratch: { homepageUrl: 'https://acme.io' } },
        setStep: vi.fn(),
      }),
    }));
    vi.doMock('@/lib/hooks/brand-profile-once', () => ({
      useBrandProfileOnce: () => ({ data: { active: null, history: [] } }),
    }));
    vi.doMock('@/lib/hooks/product-facts-once', () => ({
      useProductFactsOnce: () => ({ data: null }),
    }));
    vi.doMock('@/routes/onboarding/_wizard-shell', () => ({
      StepDots: () => null,
      WizardBackLink: () => null,
    }));
    vi.doMock('@/lib/hooks/settings', () => ({
      useSettings: () => ({ data: { mailingAddress: null } }),
      useUpdateSettings: () => ({ mutate: vi.fn() }),
    }));
    vi.doMock('@/lib/settings-client', () => ({
      getFooterSuggestions: vi.fn().mockResolvedValue({
        mailingAddress: null,
        brandLogoUrl: null,
        brandTagline: null,
        brandSocials: {},
      }),
    }));

    const { RevealStep: RS } = await import('./reveal-step');
    const { screen: s, render: r } = await import('@testing-library/react');
    r(
      <MemoryRouter>
        <RS projectId="p1" />
      </MemoryRouter>,
    );
    expect(s.getByText(/previews aren't ready yet/i)).toBeInTheDocument();
    expect(s.getByText(/couldn't read your site/i)).toBeInTheDocument();
    // Post-collapse copy points at Settings → Knowledge, not a "next step".
    expect(s.getByText(/add\s+knowledge base docs later in settings/i)).toBeInTheDocument();
    expect(s.queryByText(/on the next step/i)).not.toBeInTheDocument();
    expect(s.getByText('URL returned HTTP 404')).toBeInTheDocument();
    // Continue is never blocked
    expect(s.getByRole('button', { name: /go to your dashboard/i })).toBeInTheDocument();
    // No pane writing state
    expect(s.queryByText(/writing your email/i)).not.toBeInTheDocument();
    expect(s.queryByText(/reading your site/i)).not.toBeInTheDocument();
  });

  // State 4: none (import skipped) → "add knowledge docs" empty state
  it('status none → "add knowledge docs" empty state', async () => {
    vi.resetModules();
    vi.doMock('@/lib/hooks/import-status', () => ({
      useImportStatus: () => ({ data: { status: 'none' } }),
    }));
    vi.doMock('@/lib/hooks/starter-emails', () => ({
      useStarterEmails: () => ({ data: [] }),
      useSendStarterSample: () => ({
        mutate: vi.fn(),
        isPending: false,
        isError: false,
        variables: undefined,
      }),
    }));
    vi.doMock('@/lib/use-wizard-state', () => ({
      useWizardState: () => ({
        state: { highestStep: 2, scratch: { homepageUrl: 'https://acme.io' } },
        setStep: vi.fn(),
      }),
    }));
    vi.doMock('@/lib/hooks/brand-profile-once', () => ({
      useBrandProfileOnce: () => ({ data: { active: null, history: [] } }),
    }));
    vi.doMock('@/lib/hooks/product-facts-once', () => ({
      useProductFactsOnce: () => ({ data: null }),
    }));
    vi.doMock('@/routes/onboarding/_wizard-shell', () => ({
      StepDots: () => null,
      WizardBackLink: () => null,
    }));
    vi.doMock('@/lib/hooks/settings', () => ({
      useSettings: () => ({ data: { mailingAddress: null } }),
      useUpdateSettings: () => ({ mutate: vi.fn() }),
    }));
    vi.doMock('@/lib/settings-client', () => ({
      getFooterSuggestions: vi.fn().mockResolvedValue({
        mailingAddress: null,
        brandLogoUrl: null,
        brandTagline: null,
        brandSocials: {},
      }),
    }));

    const { RevealStep: RS } = await import('./reveal-step');
    const { screen: s, render: r } = await import('@testing-library/react');
    r(
      <MemoryRouter>
        <RS projectId="p1" />
      </MemoryRouter>,
    );
    expect(s.getByText(/previews aren't ready yet/i)).toBeInTheDocument();
    // Post-collapse copy points at Settings → Knowledge, not a "next step".
    expect(s.getByText(/add knowledge base docs later in settings/i)).toBeInTheDocument();
    expect(s.queryByText(/on the next step/i)).not.toBeInTheDocument();
    expect(s.queryByText(/couldn't read your site/i)).not.toBeInTheDocument();
    expect(s.queryByText(/writing your email/i)).not.toBeInTheDocument();
  });

  // State 5: rows exist → normal spotlight (status irrelevant)
  it('rows exist → normal spotlight regardless of status', async () => {
    vi.resetModules();
    vi.doMock('@/lib/hooks/import-status', () => ({
      useImportStatus: () => ({ data: { status: 'running' } }),
    }));
    vi.doMock('@/lib/hooks/starter-emails', () => ({
      useStarterEmails: () => ({
        data: [
          {
            id: '1',
            moment: 'welcome',
            status: 'ready',
            subjectSamples: ['W'],
            html: '<p>w</p>',
            text: 'w',
            isFallback: false,
          },
        ],
      }),
      useSendStarterSample: () => ({
        mutate: vi.fn(),
        isPending: false,
        isError: false,
        variables: undefined,
      }),
    }));
    vi.doMock('@/lib/use-wizard-state', () => ({
      useWizardState: () => ({
        state: { highestStep: 2, scratch: { homepageUrl: 'https://acme.io' } },
        setStep: vi.fn(),
      }),
    }));
    vi.doMock('@/lib/hooks/brand-profile-once', () => ({
      useBrandProfileOnce: () => ({ data: { active: null, history: [] } }),
    }));
    vi.doMock('@/lib/hooks/product-facts-once', () => ({
      useProductFactsOnce: () => ({ data: null }),
    }));
    vi.doMock('@/routes/onboarding/_wizard-shell', () => ({
      StepDots: () => null,
      WizardBackLink: () => null,
    }));
    vi.doMock('@/lib/hooks/settings', () => ({
      useSettings: () => ({ data: { mailingAddress: null } }),
      useUpdateSettings: () => ({ mutate: vi.fn() }),
    }));
    vi.doMock('@/lib/settings-client', () => ({
      getFooterSuggestions: vi.fn().mockResolvedValue({
        mailingAddress: null,
        brandLogoUrl: null,
        brandTagline: null,
        brandSocials: {},
      }),
    }));

    const { RevealStep: RS } = await import('./reveal-step');
    const { screen: s, render: r } = await import('@testing-library/react');
    r(
      <MemoryRouter>
        <RS projectId="p1" />
      </MemoryRouter>,
    );
    // Spotlight shown — tabs + email pane with subject
    expect(s.getByText('W')).toBeInTheDocument();
    expect(s.queryByText(/previews aren't ready yet/i)).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Stall timer: arms on noRows regardless of status; fires at 120 s
// ---------------------------------------------------------------------------
describe('RevealStep — stall timer', () => {
  it('arms the stall timer when noRows; shows stall copy after 120 s (status ready)', async () => {
    vi.useFakeTimers();
    vi.resetModules();
    vi.doMock('@/lib/hooks/import-status', () => ({
      useImportStatus: () => ({ data: { status: 'ready' } }),
    }));
    vi.doMock('@/lib/hooks/starter-emails', () => ({
      useStarterEmails: () => ({ data: [] }),
      useSendStarterSample: () => ({
        mutate: vi.fn(),
        isPending: false,
        isError: false,
        variables: undefined,
      }),
    }));
    vi.doMock('@/lib/use-wizard-state', () => ({
      useWizardState: () => ({
        state: { highestStep: 2, scratch: { homepageUrl: 'https://acme.io' } },
        setStep: vi.fn(),
      }),
    }));
    vi.doMock('@/lib/hooks/brand-profile-once', () => ({
      useBrandProfileOnce: () => ({ data: { active: null, history: [] } }),
    }));
    vi.doMock('@/lib/hooks/product-facts-once', () => ({
      useProductFactsOnce: () => ({ data: null }),
    }));
    vi.doMock('@/routes/onboarding/_wizard-shell', () => ({
      StepDots: () => null,
      WizardBackLink: () => null,
    }));
    vi.doMock('@/lib/hooks/settings', () => ({
      useSettings: () => ({ data: { mailingAddress: null } }),
      useUpdateSettings: () => ({ mutate: vi.fn() }),
    }));
    vi.doMock('@/lib/settings-client', () => ({
      getFooterSuggestions: vi.fn().mockResolvedValue({
        mailingAddress: null,
        brandLogoUrl: null,
        brandTagline: null,
        brandSocials: {},
      }),
    }));

    const { RevealStep: RS } = await import('./reveal-step');
    const { screen: s, render: r } = await import('@testing-library/react');
    r(
      <MemoryRouter>
        <RS projectId="p1" />
      </MemoryRouter>,
    );

    // Before timeout: BuildFeed in pending pane, no empty state
    expect(s.queryByText(/previews aren't ready yet/i)).not.toBeInTheDocument();
    // BuildFeed renders — reading line is done (status=ready), brand/product still in-flight
    expect(s.getByText(/read acme\.io/i)).toBeInTheDocument();

    // Advance past STALL_TIMEOUT_MS (120 000 ms)
    await act(async () => {
      vi.advanceTimersByTime(120_001);
    });

    expect(s.getByText(/previews aren't ready yet/i)).toBeInTheDocument();
    expect(s.getByText(/taking longer than usual/i)).toBeInTheDocument();

    vi.useRealTimers();
  });

  it('stall timer also arms when status is running', async () => {
    vi.useFakeTimers();
    vi.resetModules();
    vi.doMock('@/lib/hooks/import-status', () => ({
      useImportStatus: () => ({ data: { status: 'running' } }),
    }));
    vi.doMock('@/lib/hooks/starter-emails', () => ({
      useStarterEmails: () => ({ data: [] }),
      useSendStarterSample: () => ({
        mutate: vi.fn(),
        isPending: false,
        isError: false,
        variables: undefined,
      }),
    }));
    vi.doMock('@/lib/use-wizard-state', () => ({
      useWizardState: () => ({
        state: { highestStep: 2, scratch: { homepageUrl: 'https://acme.io' } },
        setStep: vi.fn(),
      }),
    }));
    vi.doMock('@/lib/hooks/brand-profile-once', () => ({
      useBrandProfileOnce: () => ({ data: { active: null, history: [] } }),
    }));
    vi.doMock('@/lib/hooks/product-facts-once', () => ({
      useProductFactsOnce: () => ({ data: null }),
    }));
    vi.doMock('@/routes/onboarding/_wizard-shell', () => ({
      StepDots: () => null,
      WizardBackLink: () => null,
    }));
    vi.doMock('@/lib/hooks/settings', () => ({
      useSettings: () => ({ data: { mailingAddress: null } }),
      useUpdateSettings: () => ({ mutate: vi.fn() }),
    }));
    vi.doMock('@/lib/settings-client', () => ({
      getFooterSuggestions: vi.fn().mockResolvedValue({
        mailingAddress: null,
        brandLogoUrl: null,
        brandTagline: null,
        brandSocials: {},
      }),
    }));

    const { RevealStep: RS } = await import('./reveal-step');
    const { screen: s, render: r } = await import('@testing-library/react');
    r(
      <MemoryRouter>
        <RS projectId="p1" />
      </MemoryRouter>,
    );

    await act(async () => {
      vi.advanceTimersByTime(120_001);
    });

    expect(s.getByText(/previews aren't ready yet/i)).toBeInTheDocument();
    expect(s.getByText(/taking longer than usual/i)).toBeInTheDocument();

    vi.useRealTimers();
  });

  it('failure copy wins over stall copy after 120 s (failed import)', async () => {
    vi.useFakeTimers();
    vi.resetModules();
    vi.doMock('@/lib/hooks/import-status', () => ({
      useImportStatus: () => ({
        data: { status: 'failed', errorMessage: 'URL returned HTTP 404' },
      }),
    }));
    vi.doMock('@/lib/hooks/starter-emails', () => ({
      useStarterEmails: () => ({ data: [] }),
      useSendStarterSample: () => ({
        mutate: vi.fn(),
        isPending: false,
        isError: false,
        variables: undefined,
      }),
    }));
    vi.doMock('@/lib/use-wizard-state', () => ({
      useWizardState: () => ({
        state: { highestStep: 2, scratch: { homepageUrl: 'https://acme.io' } },
        setStep: vi.fn(),
      }),
    }));
    vi.doMock('@/lib/hooks/brand-profile-once', () => ({
      useBrandProfileOnce: () => ({ data: { active: null, history: [] } }),
    }));
    vi.doMock('@/lib/hooks/product-facts-once', () => ({
      useProductFactsOnce: () => ({ data: null }),
    }));
    vi.doMock('@/routes/onboarding/_wizard-shell', () => ({
      StepDots: () => null,
      WizardBackLink: () => null,
    }));
    vi.doMock('@/lib/hooks/settings', () => ({
      useSettings: () => ({ data: { mailingAddress: null } }),
      useUpdateSettings: () => ({ mutate: vi.fn() }),
    }));
    vi.doMock('@/lib/settings-client', () => ({
      getFooterSuggestions: vi.fn().mockResolvedValue({
        mailingAddress: null,
        brandLogoUrl: null,
        brandTagline: null,
        brandSocials: {},
      }),
    }));

    const { RevealStep: RS } = await import('./reveal-step');
    const { screen: s, render: r } = await import('@testing-library/react');
    r(
      <MemoryRouter>
        <RS projectId="p1" />
      </MemoryRouter>,
    );

    await act(async () => {
      vi.advanceTimersByTime(120_001);
    });

    // Failure message must persist — NOT revert to the generic stall copy.
    expect(s.getByText(/couldn't read your site/i)).toBeInTheDocument();
    expect(s.getByText('URL returned HTTP 404')).toBeInTheDocument();
    expect(s.queryByText(/taking longer than usual/i)).not.toBeInTheDocument();

    vi.useRealTimers();
  });
});

// ---------------------------------------------------------------------------
// Build feed wiring tests
// ---------------------------------------------------------------------------
describe('RevealStep — build feed wiring', () => {
  it('renders BuildFeed in the pending branch (rows present, pending email)', () => {
    render(
      <MemoryRouter>
        <RevealStep projectId="p1" />
      </MemoryRouter>,
    );
    // Click the pending "stuck in onboarding" tab to trigger the pending pane
    fireEvent.click(screen.getByRole('button', { name: /stuck in onboarding/i }));
    // BuildFeed reading line done (importStatus='ready'), brand/product in-flight
    expect(screen.getByText(/read acme\.io/i)).toBeInTheDocument();
    // brand and product lines in-flight
    expect(screen.getByText(/learning your brand/i)).toBeInTheDocument();
    expect(screen.getByText(/reading your product/i)).toBeInTheDocument();
    // emails counter: 2 of 3 ready (welcome + trial_expiring are ready)
    expect(screen.getByText(/of 3 ready/i)).toBeInTheDocument();
  });

  it('does NOT render BuildFeed in the empty state (import failed)', async () => {
    vi.resetModules();
    vi.doMock('@/lib/hooks/import-status', () => ({
      useImportStatus: () => ({
        data: { status: 'failed', errorMessage: 'Network error' },
      }),
    }));
    vi.doMock('@/lib/hooks/starter-emails', () => ({
      useStarterEmails: () => ({ data: [] }),
      useSendStarterSample: () => ({
        mutate: vi.fn(),
        isPending: false,
        isError: false,
        variables: undefined,
      }),
    }));
    vi.doMock('@/lib/use-wizard-state', () => ({
      useWizardState: () => ({
        state: { highestStep: 2, scratch: { homepageUrl: 'https://acme.io' } },
        setStep: vi.fn(),
      }),
    }));
    vi.doMock('@/lib/hooks/brand-profile-once', () => ({
      useBrandProfileOnce: () => ({ data: { active: null, history: [] } }),
    }));
    vi.doMock('@/lib/hooks/product-facts-once', () => ({
      useProductFactsOnce: () => ({ data: null }),
    }));
    vi.doMock('@/routes/onboarding/_wizard-shell', () => ({
      StepDots: () => null,
      WizardBackLink: () => null,
    }));
    vi.doMock('@/lib/hooks/settings', () => ({
      useSettings: () => ({ data: { mailingAddress: null } }),
      useUpdateSettings: () => ({ mutate: vi.fn() }),
    }));
    vi.doMock('@/lib/settings-client', () => ({
      getFooterSuggestions: vi.fn().mockResolvedValue({
        mailingAddress: null,
        brandLogoUrl: null,
        brandTagline: null,
        brandSocials: {},
      }),
    }));

    const { RevealStep: RS } = await import('./reveal-step');
    const { screen: s, render: r } = await import('@testing-library/react');
    r(
      <MemoryRouter>
        <RS projectId="p1" />
      </MemoryRouter>,
    );
    // Empty state shown, not the feed
    expect(s.getByText(/previews aren't ready yet/i)).toBeInTheDocument();
    expect(s.queryByText(/reading acme\.io/i)).not.toBeInTheDocument();
    expect(s.queryByText(/learning your brand/i)).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Mailing address prefill (Task 4)
// ---------------------------------------------------------------------------
const EMPTY_FOOTER_CANDIDATES = {
  mailingAddress: null,
  brandLogoUrl: null,
  brandTagline: null,
  brandSocials: {},
} as const;

describe('RevealStep — mailing address prefill', () => {
  beforeEach(() => {
    mockImportStatus = { data: { status: 'ready' } };
    mockUpdateSettingsMutate.mockReset();
    vi.mocked(getFooterSuggestions).mockResolvedValue(EMPTY_FOOTER_CANDIDATES);
  });

  it('renders the mailing address field', () => {
    render(
      <MemoryRouter>
        <RevealStep projectId="p1" />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('onboarding-mailing-address')).toBeInTheDocument();
    expect(screen.getByText(/used in your email footer/i)).toBeInTheDocument();
  });

  it('prefills the field from footer suggestions when settings mailingAddress is null', async () => {
    vi.mocked(getFooterSuggestions).mockResolvedValue({
      ...EMPTY_FOOTER_CANDIDATES,
      mailingAddress: '42 Acme Blvd, Springfield, IL 62701',
    });

    render(
      <MemoryRouter>
        <RevealStep projectId="p1" />
      </MemoryRouter>,
    );

    const textarea = screen.getByTestId('onboarding-mailing-address') as HTMLTextAreaElement;
    await waitFor(() => {
      expect(textarea.value).toBe('42 Acme Blvd, Springfield, IL 62701');
    });
  });

  it('calls updateSettings with the mailingAddress on blur', async () => {
    vi.mocked(getFooterSuggestions).mockResolvedValue({
      ...EMPTY_FOOTER_CANDIDATES,
      mailingAddress: '42 Acme Blvd, Springfield',
    });

    render(
      <MemoryRouter>
        <RevealStep projectId="p1" />
      </MemoryRouter>,
    );

    const textarea = screen.getByTestId('onboarding-mailing-address');
    // Wait for the prefill to arrive
    await waitFor(() => {
      expect((textarea as HTMLTextAreaElement).value).toBe('42 Acme Blvd, Springfield');
    });

    // Simulate user blur
    fireEvent.blur(textarea);
    await waitFor(() => {
      expect(mockUpdateSettingsMutate).toHaveBeenCalledWith({
        mailingAddress: '42 Acme Blvd, Springfield',
      });
    });
  });
});
