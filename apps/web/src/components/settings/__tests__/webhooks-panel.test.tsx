import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// ── Mocks ─────────────────────────────────────────────────────────────────────

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

vi.mock('@/lib/webhooks-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/webhooks-client')>();
  return {
    ...actual,
    listWebhookEndpoints: vi.fn(),
    createWebhookEndpoint: vi.fn(),
    updateWebhookEndpoint: vi.fn(),
    deleteWebhookEndpoint: vi.fn(),
    listWebhookDeliveries: vi.fn().mockResolvedValue({
      deliveries: [],
      meta: { pagination: { total: 0, limit: 50 } },
    }),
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
Object.defineProperty(globalThis, 'navigator', {
  value: { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } },
  writable: true,
  configurable: true,
});

const webhooksMock = await import('@/lib/webhooks-client');
const { WebhooksPanel } = await import('../webhooks-panel');
type WebhookEndpointListItem = import('@/lib/webhooks-client').WebhookEndpointListItem;

function makeEndpoint(overrides: Partial<WebhookEndpointListItem> = {}): WebhookEndpointListItem {
  return {
    id: 'wh-1',
    projectId: 'proj-1',
    url: 'https://example.com/webhooks',
    events: [],
    status: 'active',
    createdAt: '2026-05-15T10:00:00.000Z',
    updatedAt: '2026-05-15T10:00:00.000Z',
    disabledAt: null,
    ...overrides,
  };
}

describe('WebhooksPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('renders the loading skeleton then the empty state when no endpoints exist', async () => {
    vi.mocked(webhooksMock.listWebhookEndpoints).mockResolvedValue([]);

    render(<WebhooksPanel projectId="proj-1" />);

    expect(screen.getByLabelText('Loading webhook endpoints')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('No webhook endpoints yet.')).toBeInTheDocument();
    });
    expect(
      screen.getByRole('button', { name: 'Create your first webhook endpoint' }),
    ).toBeInTheDocument();
  });

  it('renders rows for each endpoint with status pills', async () => {
    vi.mocked(webhooksMock.listWebhookEndpoints).mockResolvedValue([
      makeEndpoint({
        id: 'wh-1',
        url: 'https://example.com/hook-1',
        events: [],
        status: 'active',
      }),
      makeEndpoint({
        id: 'wh-2',
        url: 'https://example.com/hook-2',
        events: ['email.opened'],
        status: 'disabled',
      }),
    ]);

    render(<WebhooksPanel projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getByText('https://example.com/hook-1')).toBeInTheDocument();
    });
    expect(screen.getByText('https://example.com/hook-2')).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.getByText('Disabled')).toBeInTheDocument();
    // Empty events array surfaces as "All events"; explicit list surfaces as event-type pills.
    expect(screen.getByText('All events')).toBeInTheDocument();
    expect(screen.getByText('email.opened')).toBeInTheDocument();
  });

  it('renders the error state with a Retry button', async () => {
    vi.mocked(webhooksMock.listWebhookEndpoints).mockRejectedValue(new Error('boom'));

    render(<WebhooksPanel projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getByText("Couldn't load webhook endpoints.")).toBeInTheDocument();
    });
    expect(
      screen.getByRole('button', { name: 'Retry loading webhook endpoints' }),
    ).toBeInTheDocument();
    expect(screen.getByText('boom')).toBeInTheDocument();
  });

  it('opens the create dialog from the empty-state CTA', async () => {
    vi.mocked(webhooksMock.listWebhookEndpoints).mockResolvedValue([]);

    render(<WebhooksPanel projectId="proj-1" />);

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Create your first webhook endpoint' }),
      ).toBeInTheDocument();
    });

    await userEvent.click(
      screen.getByRole('button', { name: 'Create your first webhook endpoint' }),
    );

    // Dialog mounts in a portal — find the title that's unique to the create flow.
    await waitFor(() => {
      expect(screen.getByLabelText('Create new webhook endpoint')).toBeInTheDocument();
    });
  });

  it('removes an endpoint from the UI when the delete confirmation succeeds', async () => {
    vi.mocked(webhooksMock.listWebhookEndpoints).mockResolvedValue([
      makeEndpoint({ id: 'wh-1', url: 'https://example.com/keep', status: 'active' }),
      makeEndpoint({ id: 'wh-2', url: 'https://example.com/delete-me', status: 'active' }),
    ]);
    vi.mocked(webhooksMock.deleteWebhookEndpoint).mockResolvedValue(undefined);

    render(<WebhooksPanel projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getByText('https://example.com/delete-me')).toBeInTheDocument();
    });

    // Open the row's action menu and pick Delete…
    const menuTriggers = screen.getAllByRole('button', {
      name: /Open actions for/,
    });
    // The second row has the delete-me URL — order matches the backend
    // response (oldest first).
    await userEvent.click(menuTriggers[1]);
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete…' }));

    // Confirm dialog appears, with a permanent-removal warning.
    expect(screen.getByLabelText('Confirm delete webhook endpoint')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Confirm delete' }));

    await waitFor(() => {
      expect(webhooksMock.deleteWebhookEndpoint).toHaveBeenCalledWith('proj-1', 'wh-2');
    });
    await waitFor(() => {
      expect(screen.queryByText('https://example.com/delete-me')).not.toBeInTheDocument();
    });
    expect(screen.getByText('https://example.com/keep')).toBeInTheDocument();
  });

  it('rolls back the optimistic delete if the API call fails', async () => {
    vi.mocked(webhooksMock.listWebhookEndpoints).mockResolvedValue([
      makeEndpoint({ id: 'wh-1', url: 'https://example.com/persist', status: 'active' }),
    ]);
    vi.mocked(webhooksMock.deleteWebhookEndpoint).mockRejectedValue(new Error('network'));

    render(<WebhooksPanel projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getByText('https://example.com/persist')).toBeInTheDocument();
    });

    await userEvent.click(screen.getByRole('button', { name: /Open actions for/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete…' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm delete' }));

    // Inline error appears within the dialog.
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('network');
    });

    // Dismiss the dialog and confirm the row is still on the page.
    await userEvent.click(screen.getByRole('button', { name: 'Cancel delete' }));
    expect(screen.getByText('https://example.com/persist')).toBeInTheDocument();
  });

  it('disables an active endpoint via the confirm dialog', async () => {
    vi.mocked(webhooksMock.listWebhookEndpoints).mockResolvedValue([
      makeEndpoint({ id: 'wh-1', url: 'https://example.com/hook', status: 'active' }),
    ]);
    vi.mocked(webhooksMock.updateWebhookEndpoint).mockResolvedValue(
      makeEndpoint({ id: 'wh-1', url: 'https://example.com/hook', status: 'disabled' }),
    );

    render(<WebhooksPanel projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getByText('Active')).toBeInTheDocument();
    });

    await userEvent.click(screen.getByRole('button', { name: /Open actions for/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Disable' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm disable' }));

    await waitFor(() => {
      expect(webhooksMock.updateWebhookEndpoint).toHaveBeenCalledWith('proj-1', 'wh-1', {
        status: 'disabled',
      });
    });
    await waitFor(() => {
      expect(screen.getByText('Disabled')).toBeInTheDocument();
    });
  });

  it('renders the mobile DataCard list (one card per endpoint) when <md breakpoint is active', async () => {
    // JSDOM matchMedia mock resolves matches:false → useIsBelow('md') is true,
    // so the panel renders the mobile DataCard variant.
    vi.mocked(webhooksMock.listWebhookEndpoints).mockResolvedValue([
      makeEndpoint({ id: 'wh-1', url: 'https://example.com/a', status: 'active' }),
      makeEndpoint({ id: 'wh-2', url: 'https://example.com/b', status: 'active' }),
    ]);

    render(<WebhooksPanel projectId="proj-1" />);

    const list = await screen.findByRole('list', { name: 'Webhook endpoints' });
    expect(list.querySelectorAll('li')).toHaveLength(2);
    // Each card surfaces the URL primary + a kebab action menu trigger.
    expect(
      screen.getByRole('button', { name: 'Open actions for https://example.com/a' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Open actions for https://example.com/b' }),
    ).toBeInTheDocument();
  });
});
