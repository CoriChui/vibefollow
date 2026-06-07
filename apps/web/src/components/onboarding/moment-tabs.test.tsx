import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MomentTabs } from './moment-tabs';
import type { StarterEmail, StarterMoment } from '@/lib/starter-emails-client';

const email = (moment: StarterMoment, status: StarterEmail['status']): StarterEmail => ({
  id: moment,
  moment,
  status,
  subjectSamples: ['S'],
  html: status === 'ready' ? '<p>x</p>' : '',
  text: 'x',
  isFallback: false,
});

const byMoment = new Map<StarterMoment, StarterEmail>([
  ['welcome', email('welcome', 'ready')],
  ['onboarding_stall', email('onboarding_stall', 'pending')],
  ['trial_expiring', email('trial_expiring', 'failed')],
]);

describe('MomentTabs', () => {
  it('renders one tab per moment with its eyebrow label', () => {
    render(<MomentTabs byMoment={byMoment} active="welcome" onSelect={vi.fn()} />);
    expect(screen.getByRole('button', { name: /when someone signs up/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /stuck in onboarding/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /trial ending/i })).toBeInTheDocument();
  });

  it('marks only the active tab with aria-pressed', () => {
    render(<MomentTabs byMoment={byMoment} active="onboarding_stall" onSelect={vi.fn()} />);
    expect(screen.getByRole('button', { name: /stuck in onboarding/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: /when someone signs up/i })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('calls onSelect with the moment on click', () => {
    const onSelect = vi.fn();
    render(<MomentTabs byMoment={byMoment} active="welcome" onSelect={onSelect} />);
    fireEvent.click(screen.getByRole('button', { name: /trial ending/i }));
    expect(onSelect).toHaveBeenCalledWith('trial_expiring');
  });

  it('shows ✓ on ready tabs and a writing indicator on non-ready tabs (failed = writing)', () => {
    render(<MomentTabs byMoment={byMoment} active="welcome" onSelect={vi.fn()} />);
    const ready = screen.getByRole('button', { name: /when someone signs up/i });
    expect(ready).toHaveTextContent('✓');
    // pending AND failed both surface "writing" in the accessible name, not a check
    expect(
      screen.getByRole('button', { name: /stuck in onboarding.*writing/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /trial ending.*writing/i })).toBeInTheDocument();
    expect(ready).not.toHaveAccessibleName(expect.stringMatching(/writing/i));
  });

  it('treats a missing row as writing (no crash, no check)', () => {
    render(<MomentTabs byMoment={new Map()} active="welcome" onSelect={vi.fn()} />);
    expect(screen.getAllByRole('button', { name: /writing/i })).toHaveLength(3);
  });
});
