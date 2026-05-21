// Tests for the R16 single-page workspace. Composition route; the only
// behaviour worth proving here is that:
//   1. all four sections render their data when fetches succeed,
//   2. all four sections show skeletons while loading,
//   3. a single fetch error degrades only its own section,
//   4. "View all" links point at the canonical deep-link routes.
//
// Fetch functions are mocked at module boundary (queue / replies / analytics
// already do this — same pattern). The fetches themselves are NOT routed; the
// goal is composition coverage, not network coverage.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import type { Draft } from '@/lib/drafts-client';
import type { Reply } from '@/lib/replies-client';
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

// Mock chat-context so Dashboard renders without ChatContextProvider
vi.mock('@/lib/chat-context', () => ({
  useChatContext: () => [{ kind: 'none' }, vi.fn()],
}));

// Mock auth-context. The default founder is comfort-mode
// (chatFirstUiMode = false) so the original composition assertions
// continue to find the SectionHead + MetricStrip layout. Override
// via vi.mocked(useAuth).mockReturnValueOnce(...) for the chat-first
// branch test below.
const mockUseAuth = vi.fn().mockReturnValue({
  founder: {
    id: 'f-1',
    email: 't@example.com',
    name: 'Tester',
    status: 'active',
    plan: 'trial',
    chatFirstUiMode: false,
  },
  isAdmin: false,
  concierge: [],
  status: 'authed',
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
  refresh: vi.fn(),
  setChatFirstUiMode: vi.fn(),
  error: null,
});
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => mockUseAuth(),
}));

// Mock chat-launcher (used by HeroVoiceCard in the chat-first branch)
vi.mock('@/lib/chat-launcher', () => ({
  useChatLauncher: () => ({ openChat: vi.fn(), submit: vi.fn() }),
}));

// Stub out PinnedCardsColumn — the post-2026-05-21 dashboard always
// renders it alongside the main column, which doubles up text the
// composition tests are looking for ("r1@example.com", etc.). The
// pinned column has its own dedicated test file; here we just need
// the main column's data flow to be testable without dupes.
vi.mock('@/components/dashboard/pinned-cards-column', () => ({
  PinnedCardsColumn: () => null,
}));

// Mock the three section-level fetch functions. Each section calls one of
// these on mount; we drive the per-section assertions by resolving / rejecting
// them independently.
vi.mock('@/lib/drafts-client', () => ({
  listDrafts: vi.fn(),
  approveDraft: vi.fn(),
  editDraft: vi.fn(),
  postponeDraft: vi.fn(),
  skipDraft: vi.fn(),
}));
vi.mock('@/lib/replies-client', () => ({
  listReplies: vi.fn(),
  getReply: vi.fn(),
}));
vi.mock('@/lib/usage-client', () => ({
  getMonthlyUsage: vi.fn(),
}));
vi.mock('@/lib/insights-client', () => ({
  listInsights: vi.fn().mockResolvedValue([]),
}));

// Mock env
vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const draftsClientMock = await import('@/lib/drafts-client');
const repliesClientMock = await import('@/lib/replies-client');
const usageClientMock = await import('@/lib/usage-client');
const { Dashboard } = await import('./dashboard');

// ── Fixtures ──────────────────────────────────────────────────────────────────

function makeDraft(id: string, overrides: Partial<Draft> = {}): Draft {
  return {
    id,
    projectId: 'proj-1',
    trackedUserId: 'user-1',
    triggerRule: 'welcome',
    status: 'pending',
    subject: `Subject for ${id}`,
    bodyHtml: `<p>Body for ${id}</p>`,
    bodyText: `Body for ${id} - longer text for the snippet`,
    ctaText: null,
    ctaUrl: null,
    reasoning: null,
    confidence: null,
    escalateToHuman: false,
    escalationReason: null,
    deadlineAt: '2025-06-01T13:00:00Z',
    sentAt: null,
    editedAt: null,
    postponedAt: null,
    skippedAt: null,
    createdAt: '2025-06-01T12:00:00Z',
    updatedAt: '2025-06-01T12:00:00Z',
    ...overrides,
  };
}

function makeReply(id: string, overrides: Partial<Reply> = {}): Reply {
  return {
    id,
    projectId: 'proj-1',
    trackedUserId: 'user-1',
    draftId: null,
    providerMessageId: null,
    inReplyTo: null,
    references: null,
    fromEmail: `${id}@example.com`,
    subject: `Reply subject for ${id}`,
    bodyText: `Reply body for ${id}`,
    bodyHtml: null,
    headersRaw: {},
    state: 'received',
    tone: null,
    toneReasoning: null,
    intent: null,
    extractedData: null,
    latestReplyDraft: null,
    analysedAt: null,
    receivedAt: '2025-06-01T12:00:00Z',
    createdAt: '2025-06-01T12:00:00Z',
    updatedAt: '2025-06-01T12:00:00Z',
    ...overrides,
  };
}

function makeUsage(overrides: Partial<MonthlyUsage> = {}): MonthlyUsage {
  return {
    id: 'usage-1',
    projectId: 'proj-1',
    yearMonth: '2025-06',
    emailsSent: 42,
    draftsQueued: 19,
    repliesReceived: 7,
    recomputedAt: '2025-06-01T12:00:00Z',
    senderQuality: {
      bouncedCount: 0,
      complainedCount: 0,
      bounceRate: 0,
      complaintRate: 0,
    },
    ...overrides,
  };
}

function makeListResponse<T>(data: T[]) {
  return {
    data,
    meta: { pagination: { total: data.length, offset: 0, limit: 50 } },
  };
}

function never<T>(): Promise<T> {
  // Pending forever — used to keep a section in "loading" state.
  return new Promise<T>(() => {});
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('Dashboard route (R16)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');
  });

  afterEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    vi.useRealTimers();
  });

  describe('composition', () => {
    it('renders all four sections when fetches succeed', async () => {
      vi.mocked(usageClientMock.getMonthlyUsage).mockResolvedValue(makeUsage());
      vi.mocked(draftsClientMock.listDrafts).mockResolvedValue(
        makeListResponse([makeDraft('d1'), makeDraft('d2')]),
      );
      vi.mocked(repliesClientMock.listReplies).mockResolvedValue(
        makeListResponse([makeReply('r1'), makeReply('r2')]),
      );

      render(
        <MemoryRouter>
          <Dashboard />
        </MemoryRouter>,
      );

      // Metric strip — the headline numbers from the usage payload.
      await waitFor(() => {
        expect(screen.getByText('42')).toBeInTheDocument(); // emailsSent
        expect(screen.getByText('19')).toBeInTheDocument(); // draftsQueued
        expect(screen.getByText('7')).toBeInTheDocument(); // repliesReceived
      });

      // Draft queue snippet — uses the same DraftCard rows the full queue uses.
      expect(screen.getByText('Subject for d1')).toBeInTheDocument();
      expect(screen.getByText('Subject for d2')).toBeInTheDocument();

      // Inbox snippet.
      expect(screen.getByText('r1@example.com')).toBeInTheDocument();
      expect(screen.getByText('r2@example.com')).toBeInTheDocument();

      // Insights section — empty state copy when no insights are returned.
      await waitFor(() => {
        expect(
          screen.getByText('Nothing flagged today. The AI is on top of things.'),
        ).toBeInTheDocument();
      });
    });

    it('only fetches limited rows for the snippets', async () => {
      vi.mocked(usageClientMock.getMonthlyUsage).mockResolvedValue(makeUsage());
      vi.mocked(draftsClientMock.listDrafts).mockResolvedValue(makeListResponse([]));
      vi.mocked(repliesClientMock.listReplies).mockResolvedValue(makeListResponse([]));

      render(
        <MemoryRouter>
          <Dashboard />
        </MemoryRouter>,
      );

      // Drafts are filtered to pending + a small limit; replies just limited.
      // Exact numbers are intentionally coupled to the constants in the route
      // so a future bump to the snippet length is a deliberate change.
      await waitFor(() => {
        expect(draftsClientMock.listDrafts).toHaveBeenCalledWith('proj-1', {
          status: 'pending',
          limit: 6,
        });
        expect(repliesClientMock.listReplies).toHaveBeenCalledWith('proj-1', { limit: 6 });
      });
    });
  });

  describe('loading states', () => {
    it('shows skeletons for every section while fetches are in-flight', () => {
      // All three fetches stay pending — every section should render its
      // own aria-busy skeleton.
      type DraftsResult = Awaited<ReturnType<typeof draftsClientMock.listDrafts>>;
      type RepliesResult = Awaited<ReturnType<typeof repliesClientMock.listReplies>>;
      vi.mocked(usageClientMock.getMonthlyUsage).mockReturnValue(never<MonthlyUsage>());
      vi.mocked(draftsClientMock.listDrafts).mockReturnValue(never<DraftsResult>());
      vi.mocked(repliesClientMock.listReplies).mockReturnValue(never<RepliesResult>());

      render(
        <MemoryRouter>
          <Dashboard />
        </MemoryRouter>,
      );

      // Each section uses aria-busy on its skeleton container, so we can
      // count three independent loading regions without coupling to the
      // exact DOM structure.
      const busyRegions = screen.getAllByLabelText(/loading/i);
      expect(busyRegions.length).toBe(3);
    });
  });

  describe('per-section error isolation', () => {
    it('renders the drafts and inbox sections even when the metrics fetch fails', async () => {
      vi.mocked(usageClientMock.getMonthlyUsage).mockRejectedValue(new Error('Metrics down'));
      vi.mocked(draftsClientMock.listDrafts).mockResolvedValue(
        makeListResponse([makeDraft('d-ok')]),
      );
      vi.mocked(repliesClientMock.listReplies).mockResolvedValue(
        makeListResponse([makeReply('r-ok')]),
      );

      render(
        <MemoryRouter>
          <Dashboard />
        </MemoryRouter>,
      );

      // Failed metric strip shows its error alert.
      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent('Metrics down');
      });

      // The other two sections must still render their data.
      expect(screen.getByText('Subject for d-ok')).toBeInTheDocument();
      expect(screen.getByText('r-ok@example.com')).toBeInTheDocument();
    });

    it('renders the metric strip and inbox even when the drafts fetch fails', async () => {
      vi.mocked(usageClientMock.getMonthlyUsage).mockResolvedValue(makeUsage());
      vi.mocked(draftsClientMock.listDrafts).mockRejectedValue(new Error('Drafts down'));
      vi.mocked(repliesClientMock.listReplies).mockResolvedValue(
        makeListResponse([makeReply('r-ok')]),
      );

      render(
        <MemoryRouter>
          <Dashboard />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent('Drafts down');
      });

      expect(screen.getByText('42')).toBeInTheDocument(); // metrics still rendered
      expect(screen.getByText('r-ok@example.com')).toBeInTheDocument();
    });
  });

  describe('empty states', () => {
    it('uses formal short copy when there are no pending drafts', async () => {
      vi.mocked(usageClientMock.getMonthlyUsage).mockResolvedValue(makeUsage());
      vi.mocked(draftsClientMock.listDrafts).mockResolvedValue(makeListResponse([]));
      vi.mocked(repliesClientMock.listReplies).mockResolvedValue(makeListResponse([]));

      render(
        <MemoryRouter>
          <Dashboard />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText(/no pending drafts/i)).toBeInTheDocument();
      });
      expect(screen.getByText(/no replies yet/i)).toBeInTheDocument();
    });
  });

  describe('view-all links', () => {
    it('"View all drafts" links to /projects/queue', async () => {
      vi.mocked(usageClientMock.getMonthlyUsage).mockResolvedValue(makeUsage());
      vi.mocked(draftsClientMock.listDrafts).mockResolvedValue(makeListResponse([]));
      vi.mocked(repliesClientMock.listReplies).mockResolvedValue(makeListResponse([]));

      render(
        <MemoryRouter>
          <Dashboard />
        </MemoryRouter>,
      );

      const link = await screen.findByRole('link', { name: /view all drafts/i });
      expect(link.getAttribute('href')).toBe('/projects/queue');
    });

    it('"View all replies" links to /projects/replies', async () => {
      vi.mocked(usageClientMock.getMonthlyUsage).mockResolvedValue(makeUsage());
      vi.mocked(draftsClientMock.listDrafts).mockResolvedValue(makeListResponse([]));
      vi.mocked(repliesClientMock.listReplies).mockResolvedValue(makeListResponse([]));

      render(
        <MemoryRouter>
          <Dashboard />
        </MemoryRouter>,
      );

      const link = await screen.findByRole('link', { name: /view all replies/i });
      expect(link.getAttribute('href')).toBe('/projects/replies');
    });

    it('"View detailed analytics" link points at /projects/analytics (M2 mobile)', async () => {
      // M2 §5.2: at <md the dashboard surfaces a single chart-snippet
      // shortcut to /analytics in lieu of inline charts. The link element
      // is rendered at every viewport (visibility gated by `md:hidden`);
      // its aria-label is the canonical query handle for the link target
      // — we assert the route, not the visibility.
      vi.mocked(usageClientMock.getMonthlyUsage).mockResolvedValue(makeUsage());
      vi.mocked(draftsClientMock.listDrafts).mockResolvedValue(makeListResponse([]));
      vi.mocked(repliesClientMock.listReplies).mockResolvedValue(makeListResponse([]));

      render(
        <MemoryRouter>
          <Dashboard />
        </MemoryRouter>,
      );

      const link = await screen.findByRole('link', { name: /view detailed analytics/i });
      expect(link.getAttribute('href')).toBe('/projects/analytics');
    });
  });

  describe('no active project', () => {
    it('shows the "no active project" message in every section', async () => {
      _localStorageMock.clear(); // remove projectId

      render(
        <MemoryRouter>
          <Dashboard />
        </MemoryRouter>,
      );

      // Three alerts — one per section.
      await waitFor(() => {
        const alerts = screen.getAllByRole('alert');
        expect(alerts.length).toBe(3);
        for (const alert of alerts) {
          expect(alert).toHaveTextContent(/no active project selected/i);
        }
      });
    });
  });

  describe('chat-first branch', () => {
    it('renders the HeroVoiceCard when founder.chatFirstUiMode is true', async () => {
      // Persist the chat-first override for the duration of this test —
      // useAuth() is called on every re-render and Dashboard triggers
      // several useEffect-driven re-renders, so mockReturnValueOnce
      // gets consumed before the layout settles. Restore on teardown.
      const previous = mockUseAuth.getMockImplementation();
      mockUseAuth.mockReturnValue({
        founder: {
          id: 'f-1',
          email: 't@example.com',
          name: 'Tester',
          status: 'active',
          plan: 'trial',
          chatFirstUiMode: true,
        },
        isAdmin: false,
        concierge: [],
        status: 'authed',
        login: vi.fn(),
        register: vi.fn(),
        logout: vi.fn(),
        refresh: vi.fn(),
        setChatFirstUiMode: vi.fn(),
        error: null,
      });
      localStorage.setItem('arm.activeProjectId', 'p-1');

      try {
        const { Dashboard } = await import('./dashboard');
        render(
          <MemoryRouter>
            <Dashboard />
          </MemoryRouter>,
        );

        await waitFor(() => {
          // HeroVoiceCard's serif headline anchors the chat-first dashboard.
          expect(screen.getByText('Voice me a campaign.')).toBeTruthy();
        });
      } finally {
        if (previous) mockUseAuth.mockImplementation(previous);
      }
    });

    it('renders the ConciergeBanner in pre_event state when concierge state matches', async () => {
      const previous = mockUseAuth.getMockImplementation();
      mockUseAuth.mockReturnValue({
        founder: {
          id: 'f-1',
          email: 't@example.com',
          name: 'Tester',
          status: 'active',
          plan: 'trial',
          chatFirstUiMode: true,
        },
        isAdmin: false,
        concierge: [{ projectId: 'p-1', state: 'pre_event', firstEventReceivedAt: null }],
        status: 'authed',
        login: vi.fn(),
        register: vi.fn(),
        logout: vi.fn(),
        refresh: vi.fn(),
        setChatFirstUiMode: vi.fn(),
        error: null,
      });
      localStorage.setItem('arm.activeProjectId', 'p-1');
      localStorage.removeItem('arm.concierge.banner.dismissed.p-1');

      try {
        const { Dashboard } = await import('./dashboard');
        render(
          <MemoryRouter>
            <Dashboard />
          </MemoryRouter>,
        );

        await waitFor(() => {
          expect(screen.getByText('Get your first event in.')).toBeTruthy();
        });
      } finally {
        if (previous) mockUseAuth.mockImplementation(previous);
      }
    });
  });
});
