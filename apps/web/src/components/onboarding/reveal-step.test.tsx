import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

// Wizard scratch backing the useWizardState mock. Mutated per-test; read
// lazily at render time so reassignment between tests takes effect.
let mockScratch: Record<string, unknown> = { productFacts: { product_name: 'X' } };
vi.mock('@/lib/use-wizard-state', () => ({
  useWizardState: () => ({ state: { highestStep: 2, scratch: mockScratch } }),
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

import { RevealStep } from './reveal-step';

describe('RevealStep', () => {
  it('renders three moment tabs and a continue action', () => {
    render(
      <MemoryRouter>
        <RevealStep projectId="p1" />
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: /when someone signs up/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /stuck in onboarding/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /trial ending/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /continue|go live/i })).toBeInTheDocument();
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
    // pending moment selected → writing pane, even though welcome is ready
    expect(screen.getByText(/writing your email/i)).toBeInTheDocument();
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

  it('shows the StepDots indicator at step 2 of 7 (Fix D)', () => {
    render(
      <MemoryRouter>
        <RevealStep projectId="p1" />
      </MemoryRouter>,
    );
    const dots = screen.getByTestId('step-dots');
    expect(dots).toBeInTheDocument();
    expect(dots).toHaveAttribute('data-current', '2');
    expect(dots).toHaveAttribute('data-total', '7');
  });
});

describe('RevealStep — skeleton placeholders (Fix B)', () => {
  it('renders tabs plus a single writing pane when data is undefined', async () => {
    vi.resetModules();
    vi.doMock('@/lib/hooks/starter-emails', () => ({
      useStarterEmails: () => ({ data: undefined }),
      useSendStarterSample: () => ({
        mutate: vi.fn(),
        isPending: false,
        isError: false,
        variables: undefined,
      }),
    }));
    vi.doMock('@/routes/onboarding/_wizard-shell', () => ({
      StepDots: () => null,
      WizardBackLink: () => null,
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
    expect(s.getAllByText(/writing your email/i)).toHaveLength(1);
  });
});

describe('RevealStep — send error (Fix C)', () => {
  it('shows error message when send mutation errors', async () => {
    vi.resetModules();
    vi.doMock('@/lib/hooks/starter-emails', () => ({
      useStarterEmails: () => ({ data: [] }),
      useSendStarterSample: () => ({
        mutate: vi.fn(),
        isPending: false,
        isError: true,
        variables: undefined,
      }),
    }));
    vi.doMock('@/routes/onboarding/_wizard-shell', () => ({
      StepDots: () => null,
      WizardBackLink: () => null,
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

describe('RevealStep — empty list (generation never started)', () => {
  it('shows the empty state instead of skeletons when import did not succeed', async () => {
    vi.resetModules();
    mockScratch = {}; // no productFacts → auto-import failed or was skipped
    vi.doMock('@/lib/hooks/starter-emails', () => ({
      useStarterEmails: () => ({ data: [] }),
      useSendStarterSample: () => ({
        mutate: vi.fn(),
        isPending: false,
        isError: false,
        variables: undefined,
      }),
    }));
    vi.doMock('@/routes/onboarding/_wizard-shell', () => ({
      StepDots: () => null,
      WizardBackLink: () => null,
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
    expect(s.queryByText(/writing your email/i)).not.toBeInTheDocument();
    // Continue is never blocked
    expect(s.getByRole('button', { name: /continue/i })).toBeInTheDocument();
  });

  it('keeps skeletons during the warm-up gap when import succeeded', async () => {
    vi.resetModules();
    mockScratch = { productFacts: { product_name: 'X' } };
    vi.doMock('@/lib/hooks/starter-emails', () => ({
      useStarterEmails: () => ({ data: [] }),
      useSendStarterSample: () => ({
        mutate: vi.fn(),
        isPending: false,
        isError: false,
        variables: undefined,
      }),
    }));
    vi.doMock('@/routes/onboarding/_wizard-shell', () => ({
      StepDots: () => null,
      WizardBackLink: () => null,
    }));

    const { RevealStep: RS } = await import('./reveal-step');
    const { screen: s, render: r } = await import('@testing-library/react');
    r(
      <MemoryRouter>
        <RS projectId="p1" />
      </MemoryRouter>,
    );
    expect(s.getAllByText(/writing your email/i)).toHaveLength(1);
    expect(s.queryByText(/previews aren't ready yet/i)).not.toBeInTheDocument();
  });
});
