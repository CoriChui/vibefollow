import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import type { MonthlyUsage } from '@/lib/usage-client';

// ── localStorage shim ─────────────────────────────────────────────────────────
const _localStorageStore: Record<string, string> = {};
const _localStorageMock = {
  getItem: (key: string): string | null => _localStorageStore[key] ?? null,
  setItem: (key: string, value: string): void => {
    _localStorageStore[key] = value;
  },
  removeItem: (key: string): void => {
    delete _localStorageStore[key];
  },
  clear: (): void => {
    for (const k of Object.keys(_localStorageStore)) {
      delete _localStorageStore[k];
    }
  },
};
Object.defineProperty(globalThis, 'localStorage', {
  value: _localStorageMock,
  writable: true,
  configurable: true,
});
// ─────────────────────────────────────────────────────────────────────────────

// Mock chat-context so Analytics renders without ChatContextProvider
vi.mock('@/lib/chat-context', () => ({
  useChatContext: () => [{ kind: 'none' }, vi.fn()],
}));

// Mock usage-client
vi.mock('@/lib/usage-client', () => ({
  getMonthlyUsage: vi.fn(),
}));

vi.mock('@/lib/benchmarks-client', () => ({
  getCostSummary: vi.fn().mockResolvedValue({
    range: 'mtd',
    from: '2026-05-01T00:00:00Z',
    to: '2026-05-11T00:00:00Z',
    draftsCount: 0,
    totalCostMicroUsd: 0,
    medianCostMicroUsd: null,
    cacheHitRatio: null,
    totalInputTokens: 0,
    totalCachedInputTokens: 0,
    totalOutputTokens: 0,
    modelsUsed: [],
  }),
}));

// Mock date-utils — we need formatInClientZone to be predictable in tests
vi.mock('@/lib/date-utils', () => ({
  formatInClientZone: vi.fn((_dt: unknown, _zone: string) => '2025-06-15 10:00'),
}));

// Mock env
vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const usageClientMock = await import('@/lib/usage-client');
const { Analytics } = await import('./analytics');

function makeUsage(overrides: Partial<MonthlyUsage> = {}): MonthlyUsage {
  return {
    id: 'usage-1',
    projectId: 'proj-1',
    yearMonth: '2025-06',
    emailsSent: 120,
    draftsQueued: 150,
    repliesReceived: 42,
    recomputedAt: '2025-06-15T10:00:00Z',
    senderQuality: {
      bouncedCount: 0,
      complainedCount: 0,
      bounceRate: 0,
      complaintRate: 0,
    },
    ...overrides,
  };
}

describe('Analytics route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');
  });

  afterEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  describe('counter cards', () => {
    it('renders tracked users MTD card', async () => {
      vi.mocked(usageClientMock.getMonthlyUsage).mockResolvedValue(makeUsage());

      render(
        <MemoryRouter>
          <Analytics />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText('Replies received (MTD)')).toBeInTheDocument();
        expect(screen.getByLabelText('Replies received (MTD): 42')).toBeInTheDocument();
      });
    });

    it('renders emails sent MTD card', async () => {
      vi.mocked(usageClientMock.getMonthlyUsage).mockResolvedValue(makeUsage());

      render(
        <MemoryRouter>
          <Analytics />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText('Emails sent (MTD)')).toBeInTheDocument();
        expect(screen.getByLabelText('Emails sent (MTD): 120')).toBeInTheDocument();
      });
    });

    it('renders drafts generated MTD card', async () => {
      vi.mocked(usageClientMock.getMonthlyUsage).mockResolvedValue(makeUsage());

      render(
        <MemoryRouter>
          <Analytics />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText('Drafts queued (MTD)')).toBeInTheDocument();
        expect(screen.getByLabelText('Drafts queued (MTD): 150')).toBeInTheDocument();
      });
    });
  });

  describe('recomputedAt', () => {
    it('renders recomputedAt through formatInClientZone', async () => {
      vi.mocked(usageClientMock.getMonthlyUsage).mockResolvedValue(
        makeUsage({ recomputedAt: '2025-06-15T10:00:00Z' }),
      );

      render(
        <MemoryRouter>
          <Analytics />
        </MemoryRouter>,
      );

      await waitFor(() => {
        // The mock formatInClientZone returns '2025-06-15 10:00'
        expect(screen.getByText(/2025-06-15 10:00/)).toBeInTheDocument();
      });
    });

    it('does not render last updated line when recomputedAt is null', async () => {
      vi.mocked(usageClientMock.getMonthlyUsage).mockResolvedValue(
        makeUsage({ recomputedAt: null }),
      );

      render(
        <MemoryRouter>
          <Analytics />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.queryByText(/Last updated/)).not.toBeInTheDocument();
      });
    });
  });

  describe('error states', () => {
    it('shows error when no project is selected', async () => {
      _localStorageMock.clear();

      render(
        <MemoryRouter>
          <Analytics />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText(/no active project selected/i)).toBeInTheDocument();
      });
    });
  });
});
