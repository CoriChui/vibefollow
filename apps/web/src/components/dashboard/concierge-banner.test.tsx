import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ConciergeBanner } from './concierge-banner';
import type { ConciergeProjectState } from '@/lib/auth-client';

// ── localStorage shim ─────────────────────────────────────────────────────────
const _store: Record<string, string> = {};
const _shim = {
  getItem: (k: string): string | null => _store[k] ?? null,
  setItem: (k: string, v: string): void => {
    _store[k] = v;
  },
  removeItem: (k: string): void => {
    delete _store[k];
  },
  clear: (): void => {
    for (const k of Object.keys(_store)) delete _store[k];
  },
};
Object.defineProperty(globalThis, 'localStorage', {
  value: _shim,
  writable: true,
  configurable: true,
});
// ─────────────────────────────────────────────────────────────────────────────

const openChat = vi.fn();
const submit = vi.fn();

vi.mock('@/lib/chat-launcher', () => ({
  useChatLauncher: () => ({ openChat, submit }),
}));

const PROJECT_ID = 'p-1';

function stubState(overrides: Partial<ConciergeProjectState> = {}): ConciergeProjectState {
  return {
    projectId: PROJECT_ID,
    state: 'pre_event',
    firstEventReceivedAt: null,
    ...overrides,
  };
}

describe('ConciergeBanner', () => {
  beforeEach(() => {
    // Wipe the in-memory store between tests. Critical now that the
    // banner persists more than dismissal — the sticky `allComplete`
    // flag would otherwise leak from any test that exercises the
    // celebration card into later tests, making them paint celebration
    // instead of the checklist.
    localStorage.clear();
    openChat.mockReset();
    submit.mockReset();
  });

  it('renders nothing when conciergeState is null', () => {
    const { container } = render(<ConciergeBanner projectId={PROJECT_ID} conciergeState={null} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders nothing for legacy active projects with firstEventReceivedAt set', () => {
    // Projects created before 2026-05-21 had `state='active'` without ever
    // setting `firstEventReceivedAt`. The banner should also suppress for
    // founders running for months who later got the firstEventReceivedAt
    // backfilled — they don't need an onboarding nudge anymore.
    const { container } = render(
      <ConciergeBanner
        projectId={PROJECT_ID}
        conciergeState={stubState({
          state: 'active',
          firstEventReceivedAt: '2026-04-01T00:00:00Z',
        })}
        domainVerified={true}
        hasDraft
        hasSend
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders the live checklist with 0/4 complete on a fresh project', () => {
    render(<ConciergeBanner projectId={PROJECT_ID} conciergeState={stubState()} />);
    expect(screen.getByText(/0 of 4 complete/)).toBeTruthy();
    expect(screen.getByText(/Send your first event/)).toBeTruthy();
    expect(screen.getByText(/Verify your sending domain/)).toBeTruthy();
    expect(screen.getByText(/Wait for the AI to draft/)).toBeTruthy();
    expect(screen.getByText(/Approve or auto-send/)).toBeTruthy();
  });

  it('marks the first-event step done when concierge state advances to first_event_seen', () => {
    render(
      <ConciergeBanner
        projectId={PROJECT_ID}
        conciergeState={stubState({
          state: 'first_event_seen',
          firstEventReceivedAt: '2026-05-25T10:00:00Z',
        })}
      />,
    );
    const row = screen.getByTestId('concierge-step-first_event');
    expect(row.getAttribute('data-step-done')).toBe('true');
  });

  it('marks the domain step done when domainVerified=true', () => {
    render(
      <ConciergeBanner projectId={PROJECT_ID} conciergeState={stubState()} domainVerified={true} />,
    );
    expect(
      screen.getByTestId('concierge-step-domain_verified').getAttribute('data-step-done'),
    ).toBe('true');
  });

  it('marks the draft and send steps done when hasDraft / hasSend are true', () => {
    render(
      <ConciergeBanner projectId={PROJECT_ID} conciergeState={stubState()} hasDraft hasSend />,
    );
    expect(screen.getByTestId('concierge-step-first_draft').getAttribute('data-step-done')).toBe(
      'true',
    );
    expect(screen.getByTestId('concierge-step-first_send').getAttribute('data-step-done')).toBe(
      'true',
    );
  });

  it('the first incomplete step is the active step and shows "Do this →"', () => {
    // first_event done, domain not yet → domain row should be active
    render(
      <ConciergeBanner
        projectId={PROJECT_ID}
        conciergeState={stubState({
          state: 'first_event_seen',
          firstEventReceivedAt: '2026-05-25T10:00:00Z',
        })}
        domainVerified={false}
      />,
    );
    const domain = screen.getByTestId('concierge-step-domain_verified');
    expect(domain.getAttribute('data-step-active')).toBe('true');
    // Only the active row carries the inline CTA — the other rows don't.
    expect(domain.textContent).toContain('Do this');
    expect(screen.getByTestId('concierge-step-first_draft').textContent?.includes('Do this')).toBe(
      false,
    );
  });

  it('clicking the active row\'s "Do this →" submits a step-specific assistant prompt', () => {
    render(
      <ConciergeBanner
        projectId={PROJECT_ID}
        conciergeState={stubState({
          state: 'first_event_seen',
          firstEventReceivedAt: '2026-05-25T10:00:00Z',
        })}
        domainVerified={false}
      />,
    );
    fireEvent.click(screen.getByText(/Do this/));
    expect(openChat).toHaveBeenCalled();
    expect(submit).toHaveBeenCalledWith('Walk me through verifying my sending domain.');
  });

  it('renders no right-side "Open assistant" CTA or close button on the checklist variant', () => {
    // Per 2026-05-25 UX feedback: the active row already carries an
    // inline "Do this →" submitting a step-specific prompt, making a
    // duplicate top-level "Open assistant" CTA redundant. The banner
    // also self-retires once all four steps complete, so a manual
    // dismiss before that point is a foot-gun.
    render(<ConciergeBanner projectId={PROJECT_ID} conciergeState={stubState()} />);
    expect(screen.queryByText(/Open assistant/)).toBeNull();
    expect(screen.queryByLabelText(/Dismiss the onboarding checklist/)).toBeNull();
  });

  it('renders the celebration card once all 4 milestones are complete', () => {
    render(
      <ConciergeBanner
        projectId={PROJECT_ID}
        conciergeState={stubState({
          state: 'first_event_seen',
          firstEventReceivedAt: '2026-05-25T10:00:00Z',
        })}
        domainVerified={true}
        hasDraft
        hasSend
        recentEventName="trial_signup"
      />,
    );
    expect(screen.getByText(/First event received/)).toBeTruthy();
    expect(screen.getByText('trial_signup')).toBeTruthy();
    expect(screen.getByText(/Voice your first campaign/)).toBeTruthy();
  });

  it('celebration CTA opens the assistant and dismisses the banner', () => {
    render(
      <ConciergeBanner
        projectId={PROJECT_ID}
        conciergeState={stubState({
          state: 'first_event_seen',
          firstEventReceivedAt: '2026-05-25T10:00:00Z',
        })}
        domainVerified={true}
        hasDraft
        hasSend
      />,
    );
    fireEvent.click(screen.getByText(/Voice your first campaign/));
    expect(openChat).toHaveBeenCalled();
    expect(localStorage.getItem(`arm.concierge.banner.dismissed.${PROJECT_ID}`)).toBe('true');
  });

  it('checklist banner self-retires once all four milestones complete', () => {
    // Previously a manual dismiss button lived on the checklist variant;
    // removed 2026-05-25 because the banner already disappears the
    // moment `allComplete` flips, so the dismiss was a foot-gun.
    const { rerender } = render(
      <ConciergeBanner projectId={PROJECT_ID} conciergeState={stubState()} />,
    );
    expect(screen.getByText(/0 of 4 complete/)).toBeTruthy();
    // Flip every milestone — the checklist should disappear and the
    // celebration card takes over.
    rerender(
      <ConciergeBanner
        projectId={PROJECT_ID}
        conciergeState={stubState({
          state: 'first_event_seen',
          firstEventReceivedAt: '2026-05-25T10:00:00Z',
        })}
        domainVerified={true}
        hasDraft
        hasSend
      />,
    );
    expect(screen.queryByText(/0 of 4 complete/)).toBeNull();
    expect(screen.getByText(/First event received/)).toBeTruthy();
  });

  it('celebration card can be dismissed without clicking the CTA', () => {
    render(
      <ConciergeBanner
        projectId={PROJECT_ID}
        conciergeState={stubState({
          state: 'first_event_seen',
          firstEventReceivedAt: '2026-05-25T10:00:00Z',
        })}
        domainVerified={true}
        hasDraft
        hasSend
      />,
    );
    fireEvent.click(screen.getByLabelText(/Dismiss the celebration banner/));
    expect(screen.queryByText(/First event received/)).toBeNull();
    expect(openChat).not.toHaveBeenCalled();
  });
});
