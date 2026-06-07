import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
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
  it('renders all three moment cards and a continue action', () => {
    render(
      <MemoryRouter>
        <RevealStep projectId="p1" />
      </MemoryRouter>,
    );
    expect(screen.getByText(/when someone signs up/i)).toBeInTheDocument();
    expect(screen.getByText(/stuck in onboarding/i)).toBeInTheDocument();
    expect(screen.getByText(/trial ending/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /continue|go live/i })).toBeInTheDocument();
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
  it('renders three skeleton cards when data is undefined', async () => {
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
    // All three eyebrows must appear (placeholders are rendered for every moment)
    expect(s.getByText(/when someone signs up/i)).toBeInTheDocument();
    expect(s.getByText(/stuck in onboarding/i)).toBeInTheDocument();
    expect(s.getByText(/trial ending/i)).toBeInTheDocument();
    // All three should be in skeleton state
    expect(s.getAllByText(/writing your email/i)).toHaveLength(3);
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
    expect(s.getAllByText(/writing your email/i)).toHaveLength(3);
    expect(s.queryByText(/previews aren't ready yet/i)).not.toBeInTheDocument();
  });
});
