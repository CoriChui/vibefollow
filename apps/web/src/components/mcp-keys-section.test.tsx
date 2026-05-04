import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// ── Mocks ─────────────────────────────────────────────────────────────────────

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

vi.mock('@/lib/api', () => ({
  listMcpKeys: vi.fn(),
  issueMcpKey: vi.fn(),
  revokeMcpKey: vi.fn(),
}));

// localStorage shim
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

// ── Imports (after mocks) ─────────────────────────────────────────────────────

const apiMock = await import('@/lib/api');
const { McpKeysSection } = await import('./mcp-keys-section');

// ── Fixtures ──────────────────────────────────────────────────────────────────

function makeMcpKey(overrides: Record<string, unknown> = {}) {
  return {
    id: 'key-1',
    name: 'My MCP Key',
    last4: 'abcd',
    keyType: 'mcp',
    scopes: ['drafts:read', 'users:read'],
    status: 'active',
    lastUsedAt: null,
    createdAt: new Date().toISOString(),
    revokedAt: null,
    ...overrides,
  };
}

function makeIssuedKey(overrides: Record<string, unknown> = {}) {
  return {
    id: 'key-new',
    name: 'New Key',
    plaintext: 'AF_MCP_testkey0000000000000000032',
    last4: '0032',
    keyType: 'mcp',
    scopes: ['drafts:read', 'users:read', 'metrics:read', 'kb:read'],
    status: 'active',
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('McpKeysSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  afterEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  it('renders loading state initially', () => {
    vi.mocked(apiMock.listMcpKeys).mockReturnValue(new Promise(() => {})); // never resolves

    render(<McpKeysSection projectId="proj-1" />);

    expect(screen.getByText('Loading MCP keys…')).toBeInTheDocument();
  });

  it('renders empty state when no keys exist', async () => {
    vi.mocked(apiMock.listMcpKeys).mockResolvedValue({ keys: [] });

    render(<McpKeysSection projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getByText(/No MCP keys yet/)).toBeInTheDocument();
    });
  });

  it('renders key list with name, last4, scopes, and revoke button', async () => {
    vi.mocked(apiMock.listMcpKeys).mockResolvedValue({
      keys: [makeMcpKey({ name: 'Claude Desktop', last4: 'wxyz' })],
    });

    render(<McpKeysSection projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getByText('Claude Desktop')).toBeInTheDocument();
      expect(screen.getByText('···wxyz')).toBeInTheDocument();
      expect(screen.getByText('drafts:read')).toBeInTheDocument();
      expect(screen.getByLabelText('Revoke Claude Desktop')).toBeInTheDocument();
    });
  });

  it('shows issue form, submits, and reveals plaintext panel once', async () => {
    const user = userEvent.setup();
    vi.mocked(apiMock.listMcpKeys).mockResolvedValue({ keys: [] });
    vi.mocked(apiMock.issueMcpKey).mockResolvedValue(makeIssuedKey());

    render(<McpKeysSection projectId="proj-1" />);

    await waitFor(() => screen.getByLabelText('Issue a new MCP key'));
    await user.click(screen.getByLabelText('Issue a new MCP key'));

    // Fill name
    await user.type(screen.getByLabelText('MCP key name'), 'My Test Key');

    // Submit
    await user.click(screen.getByLabelText('Issue MCP key'));

    await waitFor(() => {
      expect(apiMock.issueMcpKey).toHaveBeenCalledWith(
        'proj-1',
        expect.objectContaining({ name: 'My Test Key' }),
      );
      // Plaintext panel appears
      expect(screen.getByLabelText('New MCP key created')).toBeInTheDocument();
      expect(screen.getByText(makeIssuedKey().plaintext)).toBeInTheDocument();
    });
  });

  it('shows PII warning when users:read:pii scope is selected', async () => {
    const user = userEvent.setup();
    vi.mocked(apiMock.listMcpKeys).mockResolvedValue({ keys: [] });

    render(<McpKeysSection projectId="proj-1" />);

    await waitFor(() => screen.getByLabelText('Issue a new MCP key'));
    await user.click(screen.getByLabelText('Issue a new MCP key'));

    // PII scope checkbox
    const piiCheckbox = screen.getByLabelText('Scope users:read:pii');
    await user.click(piiCheckbox);

    await waitFor(() => {
      expect(screen.getByText(/grants access to raw email addresses/)).toBeInTheDocument();
    });
  });

  it('revokes a key on revoke button click and removes from list', async () => {
    const user = userEvent.setup();
    vi.mocked(apiMock.listMcpKeys).mockResolvedValue({
      keys: [makeMcpKey({ id: 'key-1', name: 'Key to Revoke' })],
    });
    vi.mocked(apiMock.revokeMcpKey).mockResolvedValue(undefined);

    // window.confirm → true
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    render(<McpKeysSection projectId="proj-1" />);

    await waitFor(() => screen.getByLabelText('Revoke Key to Revoke'));
    await user.click(screen.getByLabelText('Revoke Key to Revoke'));

    await waitFor(() => {
      expect(apiMock.revokeMcpKey).toHaveBeenCalledWith('proj-1', 'key-1');
      expect(screen.queryByText('Key to Revoke')).not.toBeInTheDocument();
    });
  });

  it('shows Claude Desktop config snippet in the plaintext panel', async () => {
    const user = userEvent.setup();
    vi.mocked(apiMock.listMcpKeys).mockResolvedValue({ keys: [] });
    vi.mocked(apiMock.issueMcpKey).mockResolvedValue(makeIssuedKey());

    render(<McpKeysSection projectId="proj-1" />);

    await waitFor(() => screen.getByLabelText('Issue a new MCP key'));
    await user.click(screen.getByLabelText('Issue a new MCP key'));
    await user.type(screen.getByLabelText('MCP key name'), 'Desktop');
    await user.click(screen.getByLabelText('Issue MCP key'));

    await waitFor(() => screen.getByText('Claude Desktop config snippet'));
    await user.click(screen.getByText('Claude Desktop config snippet'));

    await waitFor(() => {
      expect(screen.getByText(/AF_MCP_KEY/)).toBeInTheDocument();
    });
  });
});
