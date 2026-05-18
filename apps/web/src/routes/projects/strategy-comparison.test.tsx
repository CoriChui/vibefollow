import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import type {
  Benchmarks,
  BenchmarksByStrategy,
  DraftGenerationStrategy,
} from '@/lib/benchmarks-client';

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

// Mock benchmarks-client
vi.mock('@/lib/benchmarks-client', async () => {
  const actual =
    await vi.importActual<typeof import('@/lib/benchmarks-client')>('@/lib/benchmarks-client');
  return {
    ...actual,
    getBenchmarksByStrategy: vi.fn(),
  };
});

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const benchmarksMock = await import('@/lib/benchmarks-client');
const { StrategyComparison } = await import('./strategy-comparison');

function makeBench(overrides: Partial<Benchmarks> = {}): Benchmarks {
  return {
    range: '30d',
    from: '2025-04-15T00:00:00Z',
    to: '2025-05-15T00:00:00Z',
    sent: 0,
    delivered: 0,
    opened: 0,
    clicked: 0,
    bounced: 0,
    complained: 0,
    replied: 0,
    uniqueRecipients: 0,
    conversions: 0,
    deliverabilityRate: null,
    bounceRate: null,
    complaintRate: null,
    openRate: null,
    clickRate: null,
    replyRate: null,
    conversionRate: null,
    ...overrides,
  };
}

function makeByStrategy(): BenchmarksByStrategy {
  const strategies: DraftGenerationStrategy[] = [
    'per_user_sonnet',
    'per_user_haiku',
    'cohort_only',
    'cohort_with_opener',
  ];
  const byStrategy = strategies.reduce(
    (acc, s) => {
      acc[s] = makeBench({ delivered: 100, opened: 30, clicked: 5 });
      return acc;
    },
    {} as Record<DraftGenerationStrategy, Benchmarks>,
  );
  return {
    range: '30d',
    from: '2025-04-15T00:00:00Z',
    to: '2025-05-15T00:00:00Z',
    byStrategy,
  };
}

describe('StrategyComparison route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');
  });

  afterEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  it('renders the four strategy cards stacked at <md', async () => {
    vi.mocked(benchmarksMock.getBenchmarksByStrategy).mockResolvedValue(makeByStrategy());

    render(
      <MemoryRouter>
        <StrategyComparison />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Per-user · Sonnet')).toBeInTheDocument();
      expect(screen.getByText('Per-user · Haiku')).toBeInTheDocument();
      expect(screen.getByText('Cohort · body only')).toBeInTheDocument();
      expect(screen.getByText('Cohort · body + Haiku opener')).toBeInTheDocument();
    });

    // M3 DoD: A/B summary cards stack at <md (grid-cols-1) — they are NOT
    // wrapped in a ChartCarousel because they're dense text, not charts.
    // Confirm by asserting that no pagination-dot tablist is rendered for
    // the strategy section.
    expect(screen.queryByLabelText(/Carousel pagination/i)).toBeNull();
  });

  it('shows error message when no project is selected', async () => {
    _localStorageMock.clear();

    render(
      <MemoryRouter>
        <StrategyComparison />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/no active project selected/i)).toBeInTheDocument();
    });
  });
});
