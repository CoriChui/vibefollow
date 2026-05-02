import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';

// ── Mock the events client ────────────────────────────────────────────────────

vi.mock('@/lib/onboarding-events-client', () => ({
  listRecentEvents: vi.fn(),
}));

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const eventsClientMock = await import('@/lib/onboarding-events-client');
const { EventVerificationPanel } = await import('./event-verification-panel');

import type { RecentEvent } from '@/lib/onboarding-events-client';

// ── Factories ─────────────────────────────────────────────────────────────────

function makeEvent(overrides: Partial<RecentEvent> = {}): RecentEvent {
  return {
    id: `evt-${Math.random().toString(36).slice(2)}`,
    name: 'user_signed_up',
    properties: {},
    receivedAt: new Date().toISOString(),
    userId: 'u_1',
    matchStatus: 'standard',
    ...overrides,
  };
}

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('EventVerificationPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders the empty state when no events have arrived', async () => {
    vi.mocked(eventsClientMock.listRecentEvents).mockResolvedValue([]);

    render(<EventVerificationPanel projectId="proj-1" pollIntervalMs={60000} />);

    await waitFor(() => {
      expect(screen.getByTestId('empty-state')).toBeInTheDocument();
    });
    expect(screen.getByTestId('empty-state')).toHaveTextContent(
      'Waiting for first event… run a test from your backend.',
    );
  });

  it('renders ✓ green icon for standard events', async () => {
    vi.mocked(eventsClientMock.listRecentEvents).mockResolvedValue([
      makeEvent({ name: 'user_signed_up', matchStatus: 'standard' }),
    ]);

    render(<EventVerificationPanel projectId="proj-1" pollIntervalMs={60000} />);

    await waitFor(() => {
      expect(screen.getByLabelText('standard event')).toBeInTheDocument();
    });
    expect(screen.getByText('user_signed_up')).toBeInTheDocument();
  });

  it('renders ⚠ yellow icon for near-miss events', async () => {
    vi.mocked(eventsClientMock.listRecentEvents).mockResolvedValue([
      makeEvent({
        name: 'user_signd_up',
        matchStatus: 'near-miss',
        nearMissTo: 'user_signed_up',
      }),
    ]);

    render(<EventVerificationPanel projectId="proj-1" pollIntervalMs={60000} />);

    await waitFor(() => {
      expect(screen.getByLabelText('near-miss event')).toBeInTheDocument();
    });
  });

  it('renders ⚪ grey icon for custom events', async () => {
    vi.mocked(eventsClientMock.listRecentEvents).mockResolvedValue([
      makeEvent({ name: 'dashboard_created', matchStatus: 'custom' }),
    ]);

    render(<EventVerificationPanel projectId="proj-1" pollIntervalMs={60000} />);

    await waitFor(() => {
      expect(screen.getByLabelText('custom event')).toBeInTheDocument();
    });
  });

  it('renders near-miss hint copy with the suggested name', async () => {
    vi.mocked(eventsClientMock.listRecentEvents).mockResolvedValue([
      makeEvent({
        name: 'user_signd_up',
        matchStatus: 'near-miss',
        nearMissTo: 'user_signed_up',
      }),
    ]);

    render(<EventVerificationPanel projectId="proj-1" pollIntervalMs={60000} />);

    await waitFor(() => {
      expect(screen.getByTestId('near-miss-hint')).toBeInTheDocument();
    });
    const hint = screen.getByTestId('near-miss-hint');
    expect(hint).toHaveTextContent('Looks like a misspelled standard event');
    expect(hint).toHaveTextContent('user_signed_up');
    // SDK method name hint
    expect(hint).toHaveTextContent('arm.users.userSignedUp(...)');
  });

  it('calls onSignupSeen when a standard user_signed_up event is received', async () => {
    const onSignupSeen = vi.fn();
    vi.mocked(eventsClientMock.listRecentEvents).mockResolvedValue([
      makeEvent({ name: 'user_signed_up', matchStatus: 'standard' }),
    ]);

    render(
      <EventVerificationPanel
        projectId="proj-1"
        onSignupSeen={onSignupSeen}
        pollIntervalMs={60000}
      />,
    );

    await waitFor(() => {
      expect(onSignupSeen).toHaveBeenCalledTimes(1);
    });
  });

  it('does NOT call onSignupSeen for near-miss user_signed_up events', async () => {
    const onSignupSeen = vi.fn();
    vi.mocked(eventsClientMock.listRecentEvents).mockResolvedValue([
      makeEvent({
        name: 'user_signd_up',
        matchStatus: 'near-miss',
        nearMissTo: 'user_signed_up',
      }),
    ]);

    render(
      <EventVerificationPanel
        projectId="proj-1"
        onSignupSeen={onSignupSeen}
        pollIntervalMs={60000}
      />,
    );

    // Allow the initial poll to complete
    await waitFor(() => {
      expect(eventsClientMock.listRecentEvents).toHaveBeenCalledTimes(1);
    });

    expect(onSignupSeen).not.toHaveBeenCalled();
  });

  it('replaces subtitle with signup verified message after user_signed_up arrives', async () => {
    vi.mocked(eventsClientMock.listRecentEvents).mockResolvedValue([
      makeEvent({ name: 'user_signed_up', matchStatus: 'standard' }),
    ]);

    render(<EventVerificationPanel projectId="proj-1" pollIntervalMs={60000} />);

    await waitFor(() => {
      expect(screen.getByTestId('signup-verified-message')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('panel-subtitle')).not.toBeInTheDocument();
  });

  it('polls again after the interval elapses', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(eventsClientMock.listRecentEvents).mockResolvedValue([]);

    render(<EventVerificationPanel projectId="proj-1" pollIntervalMs={100} />);

    // Allow the initial poll
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    const firstCount = vi.mocked(eventsClientMock.listRecentEvents).mock.calls.length;
    expect(firstCount).toBeGreaterThanOrEqual(1);

    // Advance time past the interval to trigger at least one more poll
    await act(async () => {
      vi.advanceTimersByTime(200);
      await new Promise((r) => setTimeout(r, 50));
    });

    expect(vi.mocked(eventsClientMock.listRecentEvents).mock.calls.length).toBeGreaterThan(
      firstCount,
    );
  });

  it('renders multiple events in the event list', async () => {
    vi.mocked(eventsClientMock.listRecentEvents).mockResolvedValue([
      makeEvent({ id: 'e1', name: 'user_signed_up', matchStatus: 'standard' }),
      makeEvent({ id: 'e2', name: 'dashboard_created', matchStatus: 'custom' }),
      makeEvent({
        id: 'e3',
        name: 'user_signd_up',
        matchStatus: 'near-miss',
        nearMissTo: 'user_signed_up',
      }),
    ]);

    render(<EventVerificationPanel projectId="proj-1" pollIntervalMs={60000} />);

    await waitFor(() => {
      expect(screen.getByTestId('event-list')).toBeInTheDocument();
    });
    expect(screen.getAllByTestId(/^event-row-/)).toHaveLength(3);
  });
});
