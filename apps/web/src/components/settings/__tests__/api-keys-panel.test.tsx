import { useState } from 'react';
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

const apiMock = await import('@/lib/api-keys-client');
const { ApiKeysPanel } = await import('../api-keys-panel');
type ApiKeyListItem = import('@/lib/api-keys-client').ApiKeyListItem;
const { maskedKeyDisplay } = apiMock;

function makeKey(overrides: Partial<ApiKeyListItem> = {}): ApiKeyListItem {
  return {
    id: 'k1',
    name: 'Production',
    last4: 'a1c4',
    keyType: 'ingest',
    scopes: ['ingest:write'],
    status: 'active',
    lastUsedAt: null,
    createdAt: '2026-05-15T10:00:00.000Z',
    revokedAt: null,
    ...overrides,
  };
}

interface HarnessProps {
  initial: ApiKeyListItem[];
}

function Harness({ initial }: HarnessProps) {
  const [keys, setKeys] = useState(initial);
  return (
    <ApiKeysPanel
      projectId="proj-1"
      keys={keys}
      loading={false}
      error={null}
      onRetry={() => {}}
      onChange={setKeys}
      onCreateClick={() => {}}
    />
  );
}

describe('ApiKeysPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('renders one row per key with masked key + status pill', () => {
    const keys = [
      makeKey({ id: 'k1', name: 'Production', last4: 'a1c4', status: 'active' }),
      makeKey({ id: 'k2', name: 'Legacy', last4: '99ff', status: 'revoked' }),
    ];

    render(
      <ApiKeysPanel
        projectId="proj-1"
        keys={keys}
        loading={false}
        error={null}
        onRetry={() => {}}
        onChange={() => {}}
        onCreateClick={() => {}}
      />,
    );

    expect(screen.getByText('Production')).toBeInTheDocument();
    expect(screen.getByText(maskedKeyDisplay('a1c4'))).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();

    expect(screen.getByText('Legacy')).toBeInTheDocument();
    expect(screen.getByText(maskedKeyDisplay('99ff'))).toBeInTheDocument();
    expect(screen.getByText('Revoked')).toBeInTheDocument();
  });

  it('renders "never" for a key that has not been used yet', () => {
    render(
      <ApiKeysPanel
        projectId="proj-1"
        keys={[makeKey({ lastUsedAt: null })]}
        loading={false}
        error={null}
        onRetry={() => {}}
        onChange={() => {}}
        onCreateClick={() => {}}
      />,
    );

    // Match both layouts: desktop renders a bare "never" cell, mobile DataCard
    // renders "Last used never" inline. Either is acceptable.
    expect(screen.getByText(/never/)).toBeInTheDocument();
  });

  it('renders the loading skeleton when loading=true', () => {
    render(
      <ApiKeysPanel
        projectId="proj-1"
        keys={[]}
        loading={true}
        error={null}
        onRetry={() => {}}
        onChange={() => {}}
        onCreateClick={() => {}}
      />,
    );

    expect(screen.getByLabelText('Loading API keys')).toBeInTheDocument();
  });

  it('renders the empty state and triggers onCreateClick from the CTA', async () => {
    const onCreateClick = vi.fn();
    render(
      <ApiKeysPanel
        projectId="proj-1"
        keys={[]}
        loading={false}
        error={null}
        onRetry={() => {}}
        onChange={() => {}}
        onCreateClick={onCreateClick}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Create your first API key' }));
    expect(onCreateClick).toHaveBeenCalledTimes(1);
  });

  it('opens the confirm dialog and removes the key from the UI on confirmation', async () => {
    vi.mocked(apiMock.revokeApiKey).mockResolvedValue(undefined);

    render(<Harness initial={[makeKey({ id: 'k1', name: 'Production', last4: 'a1c4' })]} />);

    await userEvent.click(screen.getByRole('button', { name: 'Revoke Production' }));

    // Confirm dialog appears.
    expect(screen.getByLabelText('Confirm revoke API key')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Confirm revoke' }));

    await waitFor(() => {
      expect(apiMock.revokeApiKey).toHaveBeenCalledWith('proj-1', 'k1');
    });
    // After success the row is removed from the visible list — revoked
    // keys are hidden in the dashboard (still persisted server-side).
    await waitFor(() => {
      expect(screen.queryByText('Production')).not.toBeInTheDocument();
    });
  });

  it('rolls back the row state if revoke fails', async () => {
    vi.mocked(apiMock.revokeApiKey).mockRejectedValue(new Error('network'));

    render(<Harness initial={[makeKey({ id: 'k1', name: 'Production', last4: 'a1c4' })]} />);

    await userEvent.click(screen.getByRole('button', { name: 'Revoke Production' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm revoke' }));

    await waitFor(() => {
      // Error message appears inside the dialog.
      expect(screen.getByText('network')).toBeInTheDocument();
    });

    // Cancel out of the dialog and ensure the row is still Active.
    await userEvent.click(screen.getByRole('button', { name: 'Cancel revoke' }));
    expect(screen.getByText('Active')).toBeInTheDocument();
  });

  it('renders the mobile DataCard list (one card per key) when <md breakpoint is active', () => {
    // JSDOM matchMedia mock returns matches:false for every query — that
    // makes useIsBelow('md') resolve to true, so the panel renders the
    // mobile DataCard layout. We assert the cards exist as <li>s inside a
    // labelled <ul>, with no <HeaderRow> grid wrapper.
    render(
      <ApiKeysPanel
        projectId="proj-1"
        keys={[makeKey({ id: 'k1', name: 'Production' })]}
        loading={false}
        error={null}
        onRetry={() => {}}
        onChange={() => {}}
        onCreateClick={() => {}}
      />,
    );

    const list = screen.getByRole('list', { name: 'API keys' });
    expect(list).toBeInTheDocument();
    expect(list.querySelectorAll('li')).toHaveLength(1);
    // Mobile card surfaces "Last used <relative>" inline — desktop showed
    // it in a dedicated column. Both surfaces still contain "never" for an
    // unused key but only the card stitches the prefix in front of it.
    expect(screen.getByText(/Last used/)).toBeInTheDocument();
  });
});
