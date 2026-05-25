// Tests for the rewritten chat-first Dashboard (2026-05-21).
//
// The page now composes four surfaces — HeroVoiceCard (always),
// SparklineStrip, ActivityFeed, and AICopilotPane (right rail). The
// metric-tile / draft-snippet / reply-snippet / insights-section
// layout it replaced has been retired; this file only proves the new
// composition contract.
//
// Fetch modules are mocked at the boundary. The AICopilotPane fetches
// its own data (insights / audiences / drafts / replies) and is
// stubbed below to keep this test focused on the main column.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import type { Draft } from '@/lib/drafts-client';
import type { Reply } from '@/lib/replies-client';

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

vi.mock('@/lib/chat-context', () => ({
  useChatContext: () => [{ kind: 'none' }, vi.fn()],
}));

const mockUseAuth = vi.fn().mockReturnValue({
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
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('@/lib/chat-launcher', () => ({
  useChatLauncher: () => ({ openChat: vi.fn(), submit: vi.fn() }),
}));

// The right rail does its own fetching; stub it so this test focuses
// on the main column's composition (the pane has its own test file).
vi.mock('@/components/dashboard/ai-copilot-pane', () => ({
  AICopilotPane: () => <aside data-testid="ai-copilot-pane-stub" />,
}));

// Mock the voice-recording hook + MediaRecorder dependencies — jsdom
// has neither, and the hero card is mounted unconditionally.
vi.mock('@/hooks/useVoiceRecording', () => ({
  useVoiceRecording: () => ({
    phase: 'idle',
    interim: '',
    elapsedMs: 0,
    error: null,
    stream: null,
    bind: {
      onMouseDown: vi.fn(),
      onMouseUp: vi.fn(),
      onMouseLeave: vi.fn(),
      onTouchStart: vi.fn(),
      onTouchEnd: vi.fn(),
      onTouchCancel: vi.fn(),
      onContextMenu: vi.fn(),
    },
    resetError: vi.fn(),
    cancel: vi.fn(),
  }),
}));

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
vi.mock('@/lib/insights-client', () => ({
  listInsights: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/lib/api/audiences', () => ({
  listAudiences: vi.fn().mockResolvedValue([]),
}));

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const draftsClientMock = await import('@/lib/drafts-client');
const repliesClientMock = await import('@/lib/replies-client');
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
    bodyText: `Body for ${id}`,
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

function makeListResponse<T>(data: T[]) {
  return {
    data,
    meta: { pagination: { total: data.length, offset: 0, limit: 50 } },
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('Dashboard route (chat-first rewrite)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');
  });

  afterEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  it('renders the HeroVoiceCard headline', async () => {
    vi.mocked(draftsClientMock.listDrafts).mockResolvedValue(makeListResponse([]));
    vi.mocked(repliesClientMock.listReplies).mockResolvedValue(makeListResponse([]));

    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /Voice me a campaign\s*\.?/ }),
      ).toBeInTheDocument();
    });
  });

  it('does not render the AI co-pilot rail (hidden post-2026-05-25)', async () => {
    // Founder feedback (call 2026-05-25): hide the generated-insights /
    // AI co-pilot pane until its UX/positioning is reworked. The pane
    // and its data sources stay mounted in code; only the render site
    // is commented out. This test pins the contract so a future
    // uncomment doesn't slip through unreviewed.
    vi.mocked(draftsClientMock.listDrafts).mockResolvedValue(makeListResponse([]));
    vi.mocked(repliesClientMock.listReplies).mockResolvedValue(makeListResponse([]));

    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );

    // Wait for the dashboard to finish its initial fetch wave before
    // asserting the pane stays absent (otherwise we'd assert against
    // the pre-paint frame).
    await waitFor(() => {
      expect(screen.queryByText(/Nothing has happened yet/i)).toBeInTheDocument();
    });
    expect(screen.queryByTestId('ai-copilot-pane-stub')).not.toBeInTheDocument();
  });

  it('renders the sparkline strip with 7-day labels', async () => {
    vi.mocked(draftsClientMock.listDrafts).mockResolvedValue(makeListResponse([]));
    vi.mocked(repliesClientMock.listReplies).mockResolvedValue(makeListResponse([]));

    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );

    const strip = await screen.findByTestId('sparkline-strip');
    expect(strip).toHaveTextContent(/Drafts · 7d/i);
    expect(strip).toHaveTextContent(/Sends · 7d/i);
    expect(strip).toHaveTextContent(/Replies · 7d/i);
  });

  it('renders the activity feed with drafts + replies merged chronologically', async () => {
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

    await waitFor(() => {
      expect(screen.getByText('Subject for d1')).toBeInTheDocument();
    });
    expect(screen.getByText('Subject for d2')).toBeInTheDocument();
    expect(screen.getByText('Reply from r1@example.com')).toBeInTheDocument();
    expect(screen.getByText('Reply from r2@example.com')).toBeInTheDocument();
  });

  it('shows a quiet empty-state when the activity feed has nothing yet', async () => {
    vi.mocked(draftsClientMock.listDrafts).mockResolvedValue(makeListResponse([]));
    vi.mocked(repliesClientMock.listReplies).mockResolvedValue(makeListResponse([]));

    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Nothing has happened yet/i)).toBeInTheDocument();
    });
  });

  it('renders an error notice when no active project is set', async () => {
    _localStorageMock.clear();

    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/no active project selected/i);
    });
  });

  it('renders the ConciergeBanner when concierge state is pre_event', async () => {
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
      concierge: [{ projectId: 'proj-1', state: 'pre_event', firstEventReceivedAt: null }],
      status: 'authed',
      login: vi.fn(),
      register: vi.fn(),
      logout: vi.fn(),
      refresh: vi.fn(),
      setChatFirstUiMode: vi.fn(),
      error: null,
    });
    _localStorageMock.removeItem('arm.concierge.banner.dismissed.proj-1');
    vi.mocked(draftsClientMock.listDrafts).mockResolvedValue(makeListResponse([]));
    vi.mocked(repliesClientMock.listReplies).mockResolvedValue(makeListResponse([]));

    try {
      render(
        <MemoryRouter>
          <Dashboard />
        </MemoryRouter>,
      );

      await waitFor(() => {
        // Post-2026-05-25 banner copy. The "Next:" prefix prepends the
        // first incomplete step, which on a fresh project is sending the
        // first event from the customer's backend.
        expect(screen.getByText(/Next: send your first event/i)).toBeInTheDocument();
      });
    } finally {
      if (previous) mockUseAuth.mockImplementation(previous);
    }
  });
});
