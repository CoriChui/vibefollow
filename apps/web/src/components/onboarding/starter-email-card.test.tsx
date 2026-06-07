import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StarterEmailCard } from './starter-email-card';
import type { StarterEmail } from '@/lib/starter-emails-client';

const base: StarterEmail = {
  id: '1',
  moment: 'welcome',
  status: 'ready',
  subjectSamples: ['Welcome!', 'Hi'],
  html: '<p>Hello</p>',
  text: 'Hello',
  isFallback: false,
};

describe('StarterEmailCard', () => {
  it('shows the moment eyebrow', () => {
    render(<StarterEmailCard email={base} onSend={vi.fn()} sending={false} />);
    expect(screen.getByText(/when someone signs up/i)).toBeInTheDocument();
  });
  it('renders a "writing" state when pending (no iframe)', () => {
    render(
      <StarterEmailCard
        email={{ ...base, status: 'pending', html: '' }}
        onSend={vi.fn()}
        sending={false}
      />,
    );
    expect(screen.getByText(/writing/i)).toBeInTheDocument();
    expect(screen.queryByTitle(/email preview/i)).not.toBeInTheDocument();
  });
  it('renders the preview iframe + first subject when ready', () => {
    render(<StarterEmailCard email={base} onSend={vi.fn()} sending={false} />);
    expect(screen.getByTitle(/email preview/i)).toBeInTheDocument();
    expect(screen.getByText('Welcome!')).toBeInTheDocument();
  });
  it('substitutes a sample name for {{first_name}} in subject, chips, and preview', () => {
    render(
      <StarterEmailCard
        email={{
          ...base,
          subjectSamples: ['Hi {{first_name}}!', 'Hey {{first_name}}'],
          html: '<p>Hello {{first_name}}</p>',
        }}
        onSend={vi.fn()}
        sending={false}
      />,
    );
    expect(screen.getByText('Hi Alex!')).toBeInTheDocument();
    expect(screen.getByText('Hey Alex')).toBeInTheDocument();
    expect(screen.getByTitle(/email preview/i).getAttribute('srcdoc')).toContain('Hello Alex');
  });
  it('renders plain text fallback (not skeleton) when ready but html is empty, and disables send', () => {
    const onSend = vi.fn();
    render(
      <StarterEmailCard
        email={{ ...base, status: 'ready', html: '', text: 'Plain fallback body' }}
        onSend={onSend}
        sending={false}
      />,
    );
    expect(screen.getByText('Plain fallback body')).toBeInTheDocument();
    expect(screen.queryByText(/writing/i)).not.toBeInTheDocument();
    expect(screen.queryByTitle(/email preview/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /send/i })).toBeDisabled();
  });
});
