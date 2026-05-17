import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// ── Mocks ─────────────────────────────────────────────────────────────────────

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

vi.mock('@/lib/webhooks-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/webhooks-client')>();
  return {
    ...actual,
    listWebhookDeliveries: vi.fn(),
    redeliverWebhook: vi.fn(),
  };
});

const _store: Record<string, string> = {};
const _localStorageMock = {
  getItem: (key: string): string | null => _store[key] ?? null,
  setItem: (key: string, value: string): void => {
    _store[key] = value;
  },
  removeItem: (key: string): void => {
    delete _store[key];
  },
  clear: (): void => {
    for (const k of Object.keys(_store)) {
      delete _store[k];
    }
  },
};
Object.defineProperty(globalThis, 'localStorage', {
  value: _localStorageMock,
  writable: true,
  configurable: true,
});

const webhooksMock = await import('@/lib/webhooks-client');
const { DeliveriesDrawer } = await import('../deliveries-drawer');
type WebhookDelivery = import('@/lib/webhooks-client').WebhookDelivery;
type WebhookEndpointListItem = import('@/lib/webhooks-client').WebhookEndpointListItem;

function makeEndpoint(): WebhookEndpointListItem {
  return {
    id: 'wh-1',
    projectId: 'proj-1',
    url: 'https://example.com/webhooks',
    events: [],
    status: 'active',
    createdAt: '2026-05-15T10:00:00.000Z',
    updatedAt: '2026-05-15T10:00:00.000Z',
    disabledAt: null,
  };
}

function makeDelivery(overrides: Partial<WebhookDelivery> = {}): WebhookDelivery {
  return {
    id: 'dlv-1',
    endpointId: 'wh-1',
    eventType: 'email.opened',
    payload: { user: 'usr_42' },
    status: 'delivered',
    responseStatus: 200,
    responseBody: 'ok',
    attempts: 1,
    nextRetryAt: null,
    deliveredAt: '2026-05-16T11:00:00.000Z',
    createdAt: '2026-05-16T10:59:59.000Z',
    updatedAt: '2026-05-16T11:00:00.000Z',
    ...overrides,
  };
}

describe('DeliveriesDrawer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it('loads deliveries when opened and renders rows by status', async () => {
    vi.mocked(webhooksMock.listWebhookDeliveries).mockResolvedValue({
      deliveries: [
        makeDelivery({ id: 'd1', status: 'delivered', eventType: 'email.opened' }),
        makeDelivery({
          id: 'd2',
          status: 'failed',
          eventType: 'email.bounced',
          attempts: 6,
          responseStatus: 500,
          responseBody: 'internal error',
        }),
        makeDelivery({
          id: 'd3',
          status: 'pending',
          eventType: 'email.replied',
          responseStatus: null,
          responseBody: null,
        }),
      ],
      meta: { pagination: { total: 3, limit: 50 } },
    });

    render(<DeliveriesDrawer projectId="proj-1" endpoint={makeEndpoint()} onClose={() => {}} />);

    await waitFor(() => {
      expect(webhooksMock.listWebhookDeliveries).toHaveBeenCalledWith('proj-1', 'wh-1', {
        limit: 50,
      });
    });

    await waitFor(() => {
      expect(screen.getByText('email.opened')).toBeInTheDocument();
    });
    expect(screen.getByText('email.bounced')).toBeInTheDocument();
    expect(screen.getByText('email.replied')).toBeInTheDocument();

    // Status pills present for each row variant.
    expect(screen.getByText('delivered')).toBeInTheDocument();
    expect(screen.getByText('failed')).toBeInTheDocument();
    expect(screen.getByText('pending')).toBeInTheDocument();

    // Only failed rows expose a Redeliver action.
    expect(screen.getAllByRole('button', { name: /Redeliver/ })).toHaveLength(1);
  });

  it('triggers redeliverWebhook and optimistically flips the row to pending', async () => {
    // First fetch returns the failed row; after redeliver, the panel re-pulls
    // and the backend now reports the same row as pending (worker has
    // re-queued it). Both the optimistic flip and the follow-up fetch should
    // result in a `pending` pill visible on screen.
    vi.mocked(webhooksMock.listWebhookDeliveries).mockResolvedValueOnce({
      deliveries: [
        makeDelivery({
          id: 'd-failed',
          status: 'failed',
          eventType: 'email.bounced',
          attempts: 6,
          responseStatus: 500,
          responseBody: 'boom',
        }),
      ],
      meta: { pagination: { total: 1, limit: 50 } },
    });
    vi.mocked(webhooksMock.listWebhookDeliveries).mockResolvedValue({
      deliveries: [
        makeDelivery({
          id: 'd-failed',
          status: 'pending',
          eventType: 'email.bounced',
          attempts: 0,
          responseStatus: null,
          responseBody: null,
        }),
      ],
      meta: { pagination: { total: 1, limit: 50 } },
    });
    vi.mocked(webhooksMock.redeliverWebhook).mockResolvedValue(undefined);

    render(<DeliveriesDrawer projectId="proj-1" endpoint={makeEndpoint()} onClose={() => {}} />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Redeliver/ })).toBeInTheDocument();
    });

    await userEvent.click(screen.getByRole('button', { name: /Redeliver/ }));

    await waitFor(() => {
      expect(webhooksMock.redeliverWebhook).toHaveBeenCalledWith('proj-1', 'wh-1', 'd-failed');
    });
    // Status pill flips to pending (either via the optimistic update or the
    // immediate re-pull on success).
    await waitFor(() => {
      expect(screen.getByText('pending')).toBeInTheDocument();
    });
  });

  it('renders the empty state when no deliveries are returned', async () => {
    vi.mocked(webhooksMock.listWebhookDeliveries).mockResolvedValue({
      deliveries: [],
      meta: { pagination: { total: 0, limit: 50 } },
    });

    render(<DeliveriesDrawer projectId="proj-1" endpoint={makeEndpoint()} onClose={() => {}} />);

    await waitFor(() => {
      expect(screen.getByText('No deliveries yet.')).toBeInTheDocument();
    });
  });

  it('polls the deliveries endpoint every 30 seconds while open', async () => {
    // shouldAdvanceTime lets queued microtasks settle each tick — without it
    // the initial fetch's promise never resolves under fake timers.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(webhooksMock.listWebhookDeliveries).mockResolvedValue({
      deliveries: [],
      meta: { pagination: { total: 0, limit: 50 } },
    });

    render(<DeliveriesDrawer projectId="proj-1" endpoint={makeEndpoint()} onClose={() => {}} />);

    // Initial fetch fires on mount.
    await waitFor(() => {
      expect(webhooksMock.listWebhookDeliveries).toHaveBeenCalledTimes(1);
    });

    // Advance time twice — the interval should fire on each 30s boundary.
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    await waitFor(() => {
      expect(webhooksMock.listWebhookDeliveries).toHaveBeenCalledTimes(2);
    });

    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    await waitFor(() => {
      expect(webhooksMock.listWebhookDeliveries).toHaveBeenCalledTimes(3);
    });
  });

  it('does not fetch when no endpoint is selected (closed state)', () => {
    render(<DeliveriesDrawer projectId="proj-1" endpoint={null} onClose={() => {}} />);
    expect(webhooksMock.listWebhookDeliveries).not.toHaveBeenCalled();
  });

  it('stops polling when the drawer closes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(webhooksMock.listWebhookDeliveries).mockResolvedValue({
      deliveries: [],
      meta: { pagination: { total: 0, limit: 50 } },
    });

    const { rerender } = render(
      <DeliveriesDrawer projectId="proj-1" endpoint={makeEndpoint()} onClose={() => {}} />,
    );

    await waitFor(() => {
      expect(webhooksMock.listWebhookDeliveries).toHaveBeenCalledTimes(1);
    });

    // Close the drawer by re-rendering with endpoint=null. The poll interval
    // must be torn down so no further fetches fire on subsequent ticks.
    rerender(<DeliveriesDrawer projectId="proj-1" endpoint={null} onClose={() => {}} />);

    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    expect(webhooksMock.listWebhookDeliveries).toHaveBeenCalledTimes(1);
  });
});
