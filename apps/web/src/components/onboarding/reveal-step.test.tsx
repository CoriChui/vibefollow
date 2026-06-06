import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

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
  useSendStarterSample: () => ({ mutate: vi.fn(), isPending: false, variables: undefined }),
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
});
