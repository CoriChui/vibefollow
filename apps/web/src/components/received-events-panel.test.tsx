import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

// localStorage shim (the client reads the auth token at module init).
const _store: Record<string, string> = {};
Object.defineProperty(globalThis, 'localStorage', {
  value: {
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
  },
  writable: true,
  configurable: true,
});

const listEventSummary = vi.fn();
vi.mock('@/lib/event-summary-client', () => ({
  listEventSummary: (...args: unknown[]) => listEventSummary(...args),
}));

const { ReceivedEventsPanel } = await import('./received-events-panel');

describe('ReceivedEventsPanel', () => {
  beforeEach(() => {
    listEventSummary.mockReset();
  });

  it('renders all 10 standard events with "not received yet" on a fresh project', async () => {
    listEventSummary.mockResolvedValue([]);
    render(<ReceivedEventsPanel projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getByTestId('received-event-user_signed_up')).toBeTruthy();
    });
    expect(screen.getByTestId('received-event-user_signed_up').getAttribute('data-received')).toBe(
      'false',
    );
    // Header reflects 0 / 10 completion.
    expect(screen.getByText(/0 of 10 standard event names have arrived/i)).toBeTruthy();
  });

  it('marks the standard rows that have arrived as received', async () => {
    listEventSummary.mockResolvedValue([
      {
        name: 'user_signed_up',
        count: 43,
        lastSeenAt: new Date(Date.now() - 5 * 60_000).toISOString(),
        matchStatus: 'standard',
      },
      {
        name: 'trial_started',
        count: 11,
        lastSeenAt: new Date(Date.now() - 60 * 60_000).toISOString(),
        matchStatus: 'standard',
      },
    ]);
    render(<ReceivedEventsPanel projectId="proj-1" />);

    await waitFor(() => {
      expect(
        screen.getByTestId('received-event-user_signed_up').getAttribute('data-received'),
      ).toBe('true');
    });
    expect(screen.getByTestId('received-event-user_signed_up').textContent).toMatch(/×43/);
    expect(screen.getByTestId('received-event-trial_started').getAttribute('data-received')).toBe(
      'true',
    );
    // Other 8 stay pending.
    expect(screen.getByTestId('received-event-payment_failed').getAttribute('data-received')).toBe(
      'false',
    );
  });

  it('lists custom event names under "Other events received"', async () => {
    listEventSummary.mockResolvedValue([
      {
        name: 'feature_x_clicked',
        count: 7,
        lastSeenAt: new Date().toISOString(),
        matchStatus: 'custom',
      },
    ]);
    render(<ReceivedEventsPanel projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getByText(/Other events received/i)).toBeTruthy();
    });
    expect(screen.getByTestId('received-event-feature_x_clicked')).toBeTruthy();
  });

  it('renders a near-miss hint with the closest standard name', async () => {
    // "user_singed_up" is a real-world typo of "user_signed_up".
    listEventSummary.mockResolvedValue([
      {
        name: 'user_singed_up',
        count: 3,
        lastSeenAt: new Date().toISOString(),
        matchStatus: 'near-miss',
        nearMissTo: 'user_signed_up',
      },
    ]);
    render(<ReceivedEventsPanel projectId="proj-1" />);

    await waitFor(() => {
      const row = screen.getByTestId('received-event-user_singed_up');
      expect(row.getAttribute('data-status')).toBe('near-miss');
      expect(row.textContent).toMatch(/did you mean/i);
      expect(row.textContent).toContain('user_signed_up');
    });
  });

  it('renders an alert when the summary fetch fails', async () => {
    listEventSummary.mockRejectedValue(new Error('500: boom'));
    render(<ReceivedEventsPanel projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toMatch(/Could not load received events/i);
    });
  });
});
