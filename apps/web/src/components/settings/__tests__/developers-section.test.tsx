import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// ── Mocks ─────────────────────────────────────────────────────────────────────

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

vi.mock('@/lib/api-keys-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-keys-client')>();
  return {
    ...actual,
    listApiKeys: vi.fn(),
    issueApiKey: vi.fn(),
    revokeApiKey: vi.fn(),
  };
});

// WebhooksPanel mounts as a sibling and triggers its own fetch on render —
// stub the whole webhooks-client surface so the DevelopersSection tests don't
// have to assert on it. Default to a quiet empty list.
vi.mock('@/lib/webhooks-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/webhooks-client')>();
  return {
    ...actual,
    listWebhookEndpoints: vi.fn().mockResolvedValue([]),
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

// localStorage shim — DevelopersSection itself doesn't use it but the env
// helper indirectly touches it via JWT token lookup in nested components.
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

const apiMock = await import('@/lib/api-keys-client');
const { DevelopersSection } = await import('../developers-section');

function makeKey(overrides: Record<string, unknown> = {}) {
  return {
    id: 'key-1',
    name: 'Production',
    last4: 'a1c4',
    keyType: 'ingest' as const,
    scopes: ['ingest:write'],
    status: 'active' as const,
    lastUsedAt: null,
    createdAt: '2026-05-15T10:00:00.000Z',
    revokedAt: null,
    ...overrides,
  };
}

describe('DevelopersSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('renders the loading skeleton then the empty state when no keys exist', async () => {
    vi.mocked(apiMock.listApiKeys).mockResolvedValue([]);

    render(<DevelopersSection projectId="proj-1" />);

    // Loading skeleton — the panel exposes aria-busy while loading.
    expect(screen.getByLabelText('Loading API keys')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('No API keys yet.')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Create your first API key' })).toBeInTheDocument();
  });

  it('renders the table when keys are returned', async () => {
    vi.mocked(apiMock.listApiKeys).mockResolvedValue([
      makeKey({ id: 'k1', name: 'Production', last4: 'a1c4' }),
      makeKey({ id: 'k2', name: 'Local dev', last4: '2f8e', status: 'active' }),
    ]);

    render(<DevelopersSection projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getByText('Production')).toBeInTheDocument();
    });
    expect(screen.getByText('Local dev')).toBeInTheDocument();
    // Masked key string is synthesized in the frontend.
    expect(screen.getByText('sk_live_••••a1c4')).toBeInTheDocument();
    expect(screen.getByText('sk_live_••••2f8e')).toBeInTheDocument();
  });

  it('renders the error state with a Retry button', async () => {
    vi.mocked(apiMock.listApiKeys).mockRejectedValue(new Error('boom'));

    render(<DevelopersSection projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getByText("Couldn't load API keys.")).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Retry loading API keys' })).toBeInTheDocument();
    expect(screen.getByText('boom')).toBeInTheDocument();
  });

  it('retries the fetch when Retry is clicked', async () => {
    vi.mocked(apiMock.listApiKeys)
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce([makeKey({ id: 'k1', name: 'Recovered' })]);

    render(<DevelopersSection projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Retry loading API keys' })).toBeInTheDocument();
    });

    await userEvent.click(screen.getByRole('button', { name: 'Retry loading API keys' }));

    await waitFor(() => {
      expect(screen.getByText('Recovered')).toBeInTheDocument();
    });
    expect(apiMock.listApiKeys).toHaveBeenCalledTimes(2);
  });

  it('renders the Coming Soon block beneath the panels', async () => {
    vi.mocked(apiMock.listApiKeys).mockResolvedValue([]);

    render(<DevelopersSection projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getByLabelText('Coming soon')).toBeInTheDocument();
    });
    // Webhook endpoints has shipped, so it's no longer in the Coming Soon list.
    const list = screen.getByLabelText('Coming soon');
    expect(list.textContent).not.toMatch(/Webhook endpoints/);
    expect(list.textContent).toMatch(/Live event log/);
    expect(list.textContent).toMatch(/Sandbox \/ test mode/);
  });

  it('filters out non-ingest (MCP) keys from the panel', async () => {
    vi.mocked(apiMock.listApiKeys).mockResolvedValue([
      makeKey({ id: 'k1', name: 'Ingest', keyType: 'ingest' }),
      makeKey({ id: 'k2', name: 'McpOnly', keyType: 'mcp' as 'ingest' }),
    ]);

    render(<DevelopersSection projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getByText('Ingest')).toBeInTheDocument();
    });
    expect(screen.queryByText('McpOnly')).not.toBeInTheDocument();
  });
});
