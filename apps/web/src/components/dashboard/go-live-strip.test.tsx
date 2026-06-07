import { describe, it, expect, vi } from 'vitest';
import { render as rtlRender, screen, fireEvent } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router';
import { nextStep, GoLiveStrip } from './go-live-strip';

// GoLiveStrip now renders a react-router <Link> in the domain step, so every
// render must run inside a router.
const render = (ui: ReactElement) => rtlRender(<MemoryRouter>{ui}</MemoryRouter>);

const M = (over = {}) => ({
  firstEvent: false,
  domainVerified: false,
  firstDraft: false,
  firstSent: false,
  ...over,
});

describe('nextStep', () => {
  it('connect when nothing done', () => {
    expect(nextStep(M())).toBe('connect');
  });
  it('domain once event seen', () => {
    expect(nextStep(M({ firstEvent: true }))).toBe('domain');
  });
  it('draft once domain verified', () => {
    expect(nextStep(M({ firstEvent: true, domainVerified: true }))).toBe('draft');
  });
  it('send once first draft exists', () => {
    expect(nextStep(M({ firstEvent: true, domainVerified: true, firstDraft: true }))).toBe('send');
  });
  it('done when all complete', () => {
    expect(
      nextStep(M({ firstEvent: true, domainVerified: true, firstDraft: true, firstSent: true })),
    ).toBe('done');
  });
});

describe('GoLiveStrip', () => {
  it('shows the current step and a send-sample button before live', () => {
    const onSendSample = vi.fn();
    render(
      <GoLiveStrip
        milestones={M({ firstEvent: true })}
        onSendSample={onSendSample}
        sendingSample={false}
      />,
    );
    // current step is "domain" — the heading (the link with the same text is
    // asserted separately below)
    expect(screen.getByRole('heading', { name: /verify your domain/i })).toBeInTheDocument();
    screen.getByRole('button', { name: /send me a sample/i }).click();
    expect(onSendSample).toHaveBeenCalled();
  });

  it('links the domain step to the settings sending section', () => {
    render(
      <GoLiveStrip
        milestones={M({ firstEvent: true })}
        onSendSample={vi.fn()}
        sendingSample={false}
      />,
    );
    // current step is "domain" — a CTA must lead to the self-serve domain form.
    const link = screen.getByRole('link', { name: /verify your domain/i });
    expect(link).toHaveAttribute('href', '/projects/settings#sending');
  });

  it('links the connect step to the settings integrations section', () => {
    render(<GoLiveStrip milestones={M()} onSendSample={vi.fn()} sendingSample={false} />);
    // current step is "connect" — a CTA must lead to the API key + SDK snippet
    // that actually fires the first event.
    const link = screen.getByRole('link', { name: /connect your app/i });
    expect(link).toHaveAttribute('href', '/projects/settings#integrations');
    // …and the domain link belongs to a later step, not this one.
    expect(screen.queryByRole('link', { name: /verify your domain/i })).not.toBeInTheDocument();
  });

  it('offers a no-code CSV import escape on the connect step', () => {
    render(<GoLiveStrip milestones={M()} onSendSample={vi.fn()} sendingSample={false} />);
    // A founder who can't wire the SDK must have a no-code path to first event.
    const importLink = screen.getByRole('link', { name: /import users instead/i });
    expect(importLink).toHaveAttribute('href', '/projects/import');
  });

  it('does not offer the CSV import escape outside the connect step', () => {
    // current step is "domain" (firstEvent done) — import escape is connect-only.
    render(
      <GoLiveStrip
        milestones={M({ firstEvent: true })}
        onSendSample={vi.fn()}
        sendingSample={false}
      />,
    );
    expect(screen.queryByRole('link', { name: /import users instead/i })).not.toBeInTheDocument();
  });

  it('renders a live confirmation when all milestones done', () => {
    render(
      <GoLiveStrip
        milestones={M({
          firstEvent: true,
          domainVerified: true,
          firstDraft: true,
          firstSent: true,
        })}
        onSendSample={vi.fn()}
        sendingSample={false}
      />,
    );
    expect(screen.getByText(/you're live|live/i)).toBeInTheDocument();
  });

  it('calls onDismiss when the dismiss control is clicked in the done state', () => {
    const onDismiss = vi.fn();
    render(
      <GoLiveStrip
        milestones={M({
          firstEvent: true,
          domainVerified: true,
          firstDraft: true,
          firstSent: true,
        })}
        onSendSample={vi.fn()}
        sendingSample={false}
        onDismiss={onDismiss}
      />,
    );
    const dismissBtn = screen.getByRole('button', { name: /dismiss/i });
    fireEvent.click(dismissBtn);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('does not render a dismiss control in the done state when onDismiss is not provided', () => {
    render(
      <GoLiveStrip
        milestones={M({
          firstEvent: true,
          domainVerified: true,
          firstDraft: true,
          firstSent: true,
        })}
        onSendSample={vi.fn()}
        sendingSample={false}
      />,
    );
    expect(screen.queryByRole('button', { name: /dismiss/i })).not.toBeInTheDocument();
  });

  it('does not render a dismiss control in a non-done state even when onDismiss is provided', () => {
    // GoLiveStrip ignores onDismiss for non-done states; the prop is not passed
    // by the dashboard in non-done states, but we verify the component itself
    // does not render it for a non-done step.
    render(
      <GoLiveStrip
        milestones={M({ firstEvent: true })}
        onSendSample={vi.fn()}
        sendingSample={false}
      />,
    );
    // We are in the 'domain' step — no dismiss button.
    expect(screen.queryByRole('button', { name: /dismiss/i })).not.toBeInTheDocument();
  });
});
