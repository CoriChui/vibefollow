import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { nextStep, GoLiveStrip } from './go-live-strip';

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
    // current step is "domain"
    expect(screen.getByText(/verify your domain/i)).toBeInTheDocument();
    screen.getByRole('button', { name: /send me a sample/i }).click();
    expect(onSendSample).toHaveBeenCalled();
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
});
