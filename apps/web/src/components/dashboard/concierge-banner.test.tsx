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

function clearDismissal() {
  try {
    localStorage.removeItem(`arm.concierge.banner.dismissed.${PROJECT_ID}`);
  } catch {
    // ignore
  }
}

describe('ConciergeBanner', () => {
  beforeEach(() => {
    clearDismissal();
    openChat.mockReset();
    submit.mockReset();
  });

  it('renders nothing for state=active', () => {
    const { container } = render(
      <ConciergeBanner
        projectId={PROJECT_ID}
        conciergeState={stubState({
          state: 'active',
          firstEventReceivedAt: '2026-04-01T00:00:00Z',
        })}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders nothing when conciergeState is null', () => {
    const { container } = render(<ConciergeBanner projectId={PROJECT_ID} conciergeState={null} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders the pre_event banner with the 4-step checklist', () => {
    render(<ConciergeBanner projectId={PROJECT_ID} conciergeState={stubState()} />);
    expect(screen.getByText('Get your first event in.')).toBeTruthy();
    expect(screen.getByText(/Copy the curl snippet/)).toBeTruthy();
    expect(screen.getByText(/Paste it into your backend/)).toBeTruthy();
    expect(screen.getByText(/Watch this banner flip/)).toBeTruthy();
    expect(screen.getByText(/Voice a campaign once you/)).toBeTruthy();
  });

  it('clicking "Open assistant" forwards a curl-snippet prompt to the chat', () => {
    render(<ConciergeBanner projectId={PROJECT_ID} conciergeState={stubState()} />);
    fireEvent.click(screen.getByText(/Open assistant/));
    expect(openChat).toHaveBeenCalled();
    expect(submit).toHaveBeenCalledWith('Show me a curl snippet for my first event.');
  });

  it('dismissal hides the banner and persists to localStorage', () => {
    const { rerender } = render(
      <ConciergeBanner projectId={PROJECT_ID} conciergeState={stubState()} />,
    );
    fireEvent.click(screen.getByLabelText(/Dismiss the first-event banner/));
    expect(screen.queryByText('Get your first event in.')).toBeNull();
    // Persistence: re-mount with the same projectId should now read dismissed=true
    rerender(<ConciergeBanner projectId={PROJECT_ID} conciergeState={stubState()} />);
    expect(screen.queryByText('Get your first event in.')).toBeNull();
    expect(localStorage.getItem(`arm.concierge.banner.dismissed.${PROJECT_ID}`)).toBe('true');
  });

  it('renders the first_event_seen celebration with the event name', () => {
    render(
      <ConciergeBanner
        projectId={PROJECT_ID}
        conciergeState={stubState({
          state: 'first_event_seen',
          firstEventReceivedAt: '2026-05-21T10:00:00Z',
        })}
        recentEventName="trial_signup"
      />,
    );
    expect(screen.getByText(/First event received/)).toBeTruthy();
    expect(screen.getByText('trial_signup')).toBeTruthy();
    expect(screen.getByText(/Voice your first campaign/)).toBeTruthy();
  });

  it('celebration CTA opens the assistant and dismisses', () => {
    render(
      <ConciergeBanner
        projectId={PROJECT_ID}
        conciergeState={stubState({
          state: 'first_event_seen',
          firstEventReceivedAt: '2026-05-21T10:00:00Z',
        })}
      />,
    );
    fireEvent.click(screen.getByText(/Voice your first campaign/));
    expect(openChat).toHaveBeenCalled();
    expect(localStorage.getItem(`arm.concierge.banner.dismissed.${PROJECT_ID}`)).toBe('true');
  });

  it('celebration banner can be dismissed without clicking the CTA', () => {
    render(
      <ConciergeBanner
        projectId={PROJECT_ID}
        conciergeState={stubState({
          state: 'first_event_seen',
          firstEventReceivedAt: '2026-05-21T10:00:00Z',
        })}
      />,
    );
    fireEvent.click(screen.getByLabelText(/Dismiss the celebration banner/));
    expect(screen.queryByText(/First event received/)).toBeNull();
    expect(openChat).not.toHaveBeenCalled();
  });
});
