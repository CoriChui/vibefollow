import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { StarterEmailPane } from './starter-email-pane';
import type { StarterEmail } from '@/lib/starter-emails-client';

const base: StarterEmail = {
  id: '1',
  moment: 'welcome',
  status: 'ready',
  subjectSamples: ['Hi {{first_name}}!', 'Hey {{first_name}}', 'Third subject'],
  html: '<p>Hello {{first_name}}</p>',
  text: 'Hello {{first_name}}',
  isFallback: false,
};

describe('StarterEmailPane', () => {
  it('renders a labeled subject row with the sample name filled in', () => {
    render(<StarterEmailPane email={base} onSend={vi.fn()} sending={false} />);
    expect(screen.getByText(/^subject$/i)).toBeInTheDocument();
    expect(screen.getByText('Hi Alex!')).toBeInTheDocument();
  });

  it('renders the email iframe at natural width — no transform scaling classes', () => {
    render(<StarterEmailPane email={base} onSend={vi.fn()} sending={false} />);
    const iframe = screen.getByTitle(/email preview/i);
    expect(iframe.getAttribute('srcdoc')).toContain('Hello Alex');
    expect(iframe.className).not.toMatch(/scale-/);
    expect(iframe.className).toContain('w-full');
  });

  it('lists alternate subjects under an explanatory label', () => {
    render(<StarterEmailPane email={base} onSend={vi.fn()} sending={false} />);
    expect(screen.getByText(/it also rotates these subject lines/i)).toBeInTheDocument();
    expect(screen.getByText('Hey Alex')).toBeInTheDocument();
    expect(screen.getByText('Third subject')).toBeInTheDocument();
  });

  it('omits the alternates section when there is only one subject', () => {
    render(
      <StarterEmailPane
        email={{ ...base, subjectSamples: ['Only one'] }}
        onSend={vi.fn()}
        sending={false}
      />,
    );
    expect(screen.queryByText(/it also rotates/i)).not.toBeInTheDocument();
  });

  it('uses the shared send label and disables while sending', () => {
    render(<StarterEmailPane email={base} onSend={vi.fn()} sending={true} />);
    expect(screen.getByRole('button', { name: /sending/i })).toBeDisabled();
  });

  it('sends on click when ready', () => {
    const onSend = vi.fn();
    render(<StarterEmailPane email={base} onSend={onSend} sending={false} />);
    const btn = screen.getByRole('button', { name: /send this email to my inbox/i });
    fireEvent.click(btn);
    expect(onSend).toHaveBeenCalled();
  });

  it('renders plain text fallback when ready but html is empty, and disables send', () => {
    render(
      <StarterEmailPane
        email={{ ...base, html: '', text: 'Plain fallback {{first_name}}' }}
        onSend={vi.fn()}
        sending={false}
      />,
    );
    expect(screen.getByText('Plain fallback Alex')).toBeInTheDocument();
    expect(screen.queryByTitle(/email preview/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /send this email/i })).toBeDisabled();
  });

  it('shows the writing state when pending (no iframe, send disabled)', () => {
    render(
      <StarterEmailPane
        email={{ ...base, status: 'pending', html: '', text: '' }}
        onSend={vi.fn()}
        sending={false}
      />,
    );
    expect(screen.getByText(/writing your email/i)).toBeInTheDocument();
    expect(screen.queryByTitle(/email preview/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /send this email/i })).toBeDisabled();
  });

  it('renders a custom pendingLabel when provided', () => {
    render(
      <StarterEmailPane
        email={{ ...base, status: 'pending', html: '', text: '' }}
        onSend={vi.fn()}
        sending={false}
        pendingLabel="Reading your site…"
      />,
    );
    expect(screen.getByText('Reading your site…')).toBeInTheDocument();
    expect(screen.queryByText(/writing your email/i)).not.toBeInTheDocument();
  });

  it('defaults to "Writing your email…" when pendingLabel is omitted', () => {
    render(
      <StarterEmailPane
        email={{ ...base, status: 'pending', html: '', text: '' }}
        onSend={vi.fn()}
        sending={false}
      />,
    );
    expect(screen.getByText('Writing your email…')).toBeInTheDocument();
  });

  it('renders pendingContent instead of pendingLabel when provided in pending state', () => {
    render(
      <StarterEmailPane
        email={{ ...base, status: 'pending', html: '', text: '' }}
        onSend={vi.fn()}
        sending={false}
        pendingContent={<div data-testid="custom-feed">My build feed</div>}
      />,
    );
    expect(screen.getByTestId('custom-feed')).toBeInTheDocument();
    expect(screen.getByText('My build feed')).toBeInTheDocument();
    expect(screen.queryByText(/writing your email/i)).not.toBeInTheDocument();
  });

  it('pendingContent does not suppress pendingLabel when the email is ready', () => {
    // pendingContent only affects the pending branch — ready emails render normally
    render(
      <StarterEmailPane
        email={base}
        onSend={vi.fn()}
        sending={false}
        pendingContent={<div data-testid="should-not-render">feed</div>}
      />,
    );
    // Ready email shows subject + iframe, not the pendingContent
    expect(screen.getByTitle(/email preview/i)).toBeInTheDocument();
    expect(screen.queryByTestId('should-not-render')).not.toBeInTheDocument();
  });

  it('falls back to pendingLabel pulse when pendingContent is undefined', () => {
    render(
      <StarterEmailPane
        email={{ ...base, status: 'pending', html: '', text: '' }}
        onSend={vi.fn()}
        sending={false}
        pendingLabel="Custom label"
        pendingContent={undefined}
      />,
    );
    expect(screen.getByText('Custom label')).toBeInTheDocument();
  });
});
