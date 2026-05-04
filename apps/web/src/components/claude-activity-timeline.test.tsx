import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

// ── Mocks ─────────────────────────────────────────────────────────────────────

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

vi.mock('@/lib/api', () => ({
  listAgentActions: vi.fn(),
}));

// localStorage shim
const _store: Record<string, string> = {};
Object.defineProperty(globalThis, 'localStorage', {
  value: {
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
  },
  writable: true,
  configurable: true,
});

// ── Imports (after mocks) ─────────────────────────────────────────────────────

const apiMock = await import('@/lib/api');
const { ClaudeActivityTimeline } = await import('./claude-activity-timeline');

// ── Fixtures ──────────────────────────────────────────────────────────────────

function makeAgentAction(overrides: Record<string, unknown> = {}) {
  return {
    id: 'action-1',
    toolName: 'list_users',
    createdAt: new Date('2026-01-01T12:00:00Z').toISOString(),
    status: 'executed',
    apiKeyName: 'My MCP Key',
    ipAddress: '127.0.0.1',
    ...overrides,
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('ClaudeActivityTimeline', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('renders empty state when no actions', async () => {
    vi.mocked(apiMock.listAgentActions).mockResolvedValue({ actions: [] });

    render(<ClaudeActivityTimeline projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getByLabelText('No Claude activity yet')).toBeInTheDocument();
    });
  });

  it('renders action rows with toolName, apiKeyName, status, and ip', async () => {
    vi.mocked(apiMock.listAgentActions).mockResolvedValue({
      actions: [makeAgentAction({ toolName: 'af_list_users', apiKeyName: 'Desktop Key' })],
    });

    render(<ClaudeActivityTimeline projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getByText('af_list_users')).toBeInTheDocument();
      expect(screen.getByText('Desktop Key')).toBeInTheDocument();
      expect(screen.getByText('executed')).toBeInTheDocument();
      expect(screen.getByText('127.0.0.1')).toBeInTheDocument();
    });
  });

  it('calls listAgentActions with surface=mcp_stdio and limit=50', async () => {
    vi.mocked(apiMock.listAgentActions).mockResolvedValue({ actions: [] });

    render(<ClaudeActivityTimeline projectId="proj-1" />);

    await waitFor(() => {
      expect(apiMock.listAgentActions).toHaveBeenCalledWith(
        'proj-1',
        expect.objectContaining({ surface: 'mcp_stdio', limit: 50 }),
      );
    });
  });

  it('polls again after 30 seconds using real timers', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(apiMock.listAgentActions).mockResolvedValue({ actions: [] });

    render(<ClaudeActivityTimeline projectId="proj-1" />);

    // First call on mount
    await waitFor(() => {
      expect(apiMock.listAgentActions).toHaveBeenCalledTimes(1);
    });

    // Advance 30 seconds
    await vi.advanceTimersByTimeAsync(30_000);

    await waitFor(() => {
      expect(apiMock.listAgentActions).toHaveBeenCalledTimes(2);
    });

    vi.useRealTimers();
  });

  it('renders dash for null ipAddress', async () => {
    vi.mocked(apiMock.listAgentActions).mockResolvedValue({
      actions: [makeAgentAction({ ipAddress: null })],
    });

    render(<ClaudeActivityTimeline projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getByText('—')).toBeInTheDocument();
    });
  });
});
