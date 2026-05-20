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
  // Returns null so the SubjectAbPanel is hidden by default in existing
  // analytics tests. Tests that exercise the panel can override per-case.
  getSubjectAbSummary: vi.fn().mockResolvedValue(null),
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

  describe('chart carousel (mobile)', () => {
    // jsdom matchMedia mock resolves useIsBelow('md') → true so the
    // ChartCarousel renders its snap-strip + pagination dots branch.
    it('renders pagination dots for the MTD metric carousel at <md', async () => {
      vi.mocked(usageClientMock.getMonthlyUsage).mockResolvedValue(makeUsage());

      render(
        <MemoryRouter>
          <Analytics />
        </MemoryRouter>,
      );

      // 3 MTD metrics + 3 sender-quality metrics + 3 cost metrics = 9 dots
      // across three carousels. We just assert that *some* tab dots
      // render — the dot count itself is covered by the carousel unit
      // spec; here we're confirming the wrapper is wired up in the
      // analytics route.
      await waitFor(() => {
        const dots = screen.getAllByRole('tab');
        expect(dots.length).toBeGreaterThanOrEqual(3);
      });
    });
  });

  describe('sender quality threshold', () => {
    // The threshold logic was the source of the "1.0% complaint rate at n=92
    // reads as At risk" alarm pattern. These tests lock the behaviour so the
    // calibrating-below-N regime can't silently regress: below the threshold
    // we show rate values but suppress tone + composite verdict; above it
    // both tone and verdict activate.

    it('below 200 sends: shows rate values + Calibrating composite, suppresses tone', async () => {
      vi.mocked(usageClientMock.getMonthlyUsage).mockResolvedValue(
        makeUsage({
          emailsSent: 92,
          senderQuality: {
            bouncedCount: 1,
            complainedCount: 1,
            bounceRate: 0.01087,
            complaintRate: 0.01087,
          },
        }),
      );

      render(
        <MemoryRouter>
          <Analytics />
        </MemoryRouter>,
      );

      await waitFor(() => {
        // Rates show their real value on both cards (aria-label is the
        // unambiguous selector since both render the same percentage).
        expect(screen.getByLabelText('Bounce rate: 1.1%')).toBeInTheDocument();
        expect(screen.getByLabelText('Complaint rate: 1.1%')).toBeInTheDocument();
        // Calibrating footnote present on both rate cards
        expect(screen.getAllByText(/calibrating below 200 sends/i)).toHaveLength(2);
        // Composite verdict suppressed
        expect(screen.getByLabelText('Sender health: Calibrating')).toBeInTheDocument();
        expect(
          screen.getByText(/composite verdict activates after 200 sends/i),
        ).toBeInTheDocument();
        // No "At risk" alarm at this sample size
        expect(screen.queryByLabelText(/Sender health: At risk/i)).not.toBeInTheDocument();
      });
    });

    it('above 200 sends with healthy rates: composite verdict activates as Healthy', async () => {
      vi.mocked(usageClientMock.getMonthlyUsage).mockResolvedValue(
        makeUsage({
          emailsSent: 1000,
          senderQuality: {
            bouncedCount: 5,
            complainedCount: 0,
            bounceRate: 0.005,
            complaintRate: 0,
          },
        }),
      );

      render(
        <MemoryRouter>
          <Analytics />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByLabelText('Sender health: Healthy')).toBeInTheDocument();
        expect(
          screen.getByText(/both metrics inside target — no action needed/i),
        ).toBeInTheDocument();
        // Calibrating footnote gone above threshold
        expect(screen.queryByText(/calibrating below 200 sends/i)).not.toBeInTheDocument();
      });
    });

    it('above 200 sends with bad rates: composite verdict activates as At risk', async () => {
      vi.mocked(usageClientMock.getMonthlyUsage).mockResolvedValue(
        makeUsage({
          emailsSent: 1000,
          senderQuality: {
            bouncedCount: 60,
            complainedCount: 10,
            bounceRate: 0.06,
            complaintRate: 0.01,
          },
        }),
      );

      render(
        <MemoryRouter>
          <Analytics />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByLabelText('Sender health: At risk')).toBeInTheDocument();
        expect(
          screen.getByText(/pause sends and investigate before deliverability drops further/i),
        ).toBeInTheDocument();
      });
    });
  });
});
