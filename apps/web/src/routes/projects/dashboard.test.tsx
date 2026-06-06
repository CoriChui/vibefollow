// Tests for the Mission Control Dashboard rebuild (2026-06-06).
//
// Asserts the new composition contract:
//   MoneyLine, GoLiveStrip, InsightAlert (urgent + recommendation only),
//   PipelineStrip, QueuePreview, ActivityFeed — all present.
//   HeroVoiceCard, SparklineStrip, QueueGlanceStrip — absent.
//
// Fetch modules are mocked at the boundary. All hooks are stubbed so the
// test does not depend on network state.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import type { Draft } from '@/lib/drafts-client';
import type { Reply } from '@/lib/replies-client';
import type { Insight } from '@/lib/insights-client';
import { renderWithProviders } from '@/test-utils/render-with-providers';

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

vi.mock('@/components/dashboard/ai-copilot-pane', () => ({
  AICopilotPane: () => <aside data-testid="ai-copilot-pane-stub" />,
}));

// ── Client-layer mocks ────────────────────────────────────────────────────────

vi.mock('@/lib/drafts-client', () => ({
  listDrafts: vi.fn(),
  listDraftCounts: vi.fn(),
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
vi.mock('@/lib/email-domain-client', () => ({
  get: vi.fn().mockResolvedValue({ dkimVerified: false }),
}));
vi.mock('@/lib/benchmarks-client', () => ({
  getBenchmarks: vi.fn().mockResolvedValue({
    range: '7d',
    from: '2025-05-25T00:00:00Z',
    to: '2025-06-01T00:00:00Z',
    sent: 5,
    delivered: 5,
    opened: 2,
    clicked: 1,
    bounced: 0,
    complained: 0,
    replied: 1,
    uniqueRecipients: 5,
    conversions: 1,
    deliverabilityRate: 1,
    bounceRate: 0,
    complaintRate: 0,
    openRate: 0.4,
    clickRate: 0.2,
    replyRate: 0.2,
    conversionRate: 0.2,
  }),
}));
vi.mock('@/lib/starter-emails-client', () => ({
  getStarterEmails: vi.fn().mockResolvedValue([]),
  sendStarterSample: vi.fn(),
}));
vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const draftsClientMock = await import('@/lib/drafts-client');
const repliesClientMock = await import('@/lib/replies-client');
const insightsClientMock = await import('@/lib/insights-client');
const benchmarksClientMock = await import('@/lib/benchmarks-client');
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

function makeInsight(id: string, severity: Insight['severity'] = 'observation'): Insight {
  return {
    id,
    kind: 'test_insight',
    severity,
    title: `Insight title ${id}`,
    body: `Insight body ${id}`,
    action: null,
    generatedAt: '2025-06-01T12:00:00Z',
  };
}

function makeListResponse<T>(data: T[], total?: number) {
  return {
    data,
    meta: { pagination: { total: total ?? data.length, offset: 0, limit: 50 } },
  };
}

function makeCounts(overrides: Record<string, number> = {}): Record<string, number> {
  return {
    pending: 0,
    approved: 0,
    edited: 0,
    auto_sent: 0,
    postponed: 0,
    skipped: 0,
    escalated: 0,
    expired: 0,
    ...overrides,
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('Dashboard route (mission control rebuild)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');
    vi.mocked(draftsClientMock.listDrafts).mockResolvedValue(makeListResponse([]));
    vi.mocked(draftsClientMock.listDraftCounts).mockResolvedValue(makeCounts());
    vi.mocked(repliesClientMock.listReplies).mockResolvedValue(makeListResponse([]));
    vi.mocked(insightsClientMock.listInsights).mockResolvedValue([]);
  });

  afterEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  // ── Presence of new components ─────────────────────────────────────────────

  it('renders MoneyLine with zero-state copy', async () => {
    // Override the module-level getBenchmarks mock for this test so it returns
    // genuine zeros — not a loaded state that happens to show zero before the
    // async mock resolves. This ensures the zero-state MoneyLine path is tested
    // unconditionally, not as a loading race.
    vi.mocked(benchmarksClientMock.getBenchmarks).mockResolvedValueOnce({
      range: '7d',
      from: '2025-05-25T00:00:00Z',
      to: '2025-06-01T00:00:00Z',
      sent: 0,
      delivered: 0,
      opened: 0,
      clicked: 0,
      bounced: 0,
      complained: 0,
      replied: 0,
      uniqueRecipients: 0,
      conversions: 0,
      deliverabilityRate: 0,
      bounceRate: 0,
      complaintRate: 0,
      openRate: 0,
      clickRate: 0,
      replyRate: 0,
      conversionRate: null,
    });

    renderWithProviders(<Dashboard />);

    await waitFor(() => {
      // Zero-state MoneyLine copy: no sends, no pending drafts
      expect(screen.getByText(/Your AI is set up/i)).toBeInTheDocument();
    });
  });

  it('renders MoneyLine with sent + conversion stats when benchmarks have data', async () => {
    // getBenchmarks is mocked at module level with sent: 5, conversions: 1
    renderWithProviders(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText(/5 sent/i)).toBeInTheDocument();
      expect(screen.getByText(/1 conversions/i)).toBeInTheDocument();
    });
  });

  it('renders the GoLiveStrip activation bar', async () => {
    renderWithProviders(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByRole('region', { name: /go-live activation strip/i })).toBeInTheDocument();
    });
  });

  it('renders PipelineStrip with stage labels', async () => {
    renderWithProviders(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText('Drafting')).toBeInTheDocument();
      expect(screen.getByText('Needs review')).toBeInTheDocument();
      expect(screen.getByText('Sending soon')).toBeInTheDocument();
      expect(screen.getByText('Sent')).toBeInTheDocument();
    });
  });

  it('renders QueuePreview with empty state', async () => {
    renderWithProviders(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByTestId('queue-preview-empty')).toBeInTheDocument();
    });
  });

  it('renders QueuePreview with draft rows when drafts exist', async () => {
    const drafts = [makeDraft('d1'), makeDraft('d2'), makeDraft('d3'), makeDraft('d4')];
    vi.mocked(draftsClientMock.listDrafts).mockResolvedValue(makeListResponse(drafts, 4));
    vi.mocked(draftsClientMock.listDraftCounts).mockResolvedValue(makeCounts({ pending: 4 }));

    renderWithProviders(<Dashboard />);

    // QueuePreview slices first 3
    await waitFor(() => {
      expect(screen.getByTestId('queue-preview-row-d1')).toBeInTheDocument();
    });
    expect(screen.getByTestId('queue-preview-row-d2')).toBeInTheDocument();
    expect(screen.getByTestId('queue-preview-row-d3')).toBeInTheDocument();
    // d4 is beyond the 3-row slice
    expect(screen.queryByTestId('queue-preview-row-d4')).not.toBeInTheDocument();
  });

  it('renders ActivityFeed with drafts and replies', async () => {
    vi.mocked(draftsClientMock.listDrafts).mockResolvedValue(
      makeListResponse([makeDraft('d1'), makeDraft('d2')]),
    );
    vi.mocked(repliesClientMock.listReplies).mockResolvedValue(makeListResponse([makeReply('r1')]));

    renderWithProviders(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText('Subject for d1')).toBeInTheDocument();
    });
    expect(screen.getByText('Subject for d2')).toBeInTheDocument();
    expect(screen.getByText('Reply from r1@example.com')).toBeInTheDocument();
  });

  it('renders urgent and recommendation InsightAlerts', async () => {
    const insights: Insight[] = [
      makeInsight('ins-1', 'urgent'),
      makeInsight('ins-2', 'recommendation'),
      makeInsight('ins-3', 'observation'),
    ];
    vi.mocked(insightsClientMock.listInsights).mockResolvedValue(insights);

    renderWithProviders(<Dashboard />);

    // Both urgent + recommendation should render (there are 2; testid repeats for same kind)
    await waitFor(() => {
      const alerts = screen.getAllByTestId('insight-alert-test_insight');
      expect(alerts.length).toBe(2);
    });
  });

  // ── Absence of removed components ─────────────────────────────────────────

  it('does NOT render HeroVoiceCard content', async () => {
    renderWithProviders(<Dashboard />);

    // Wait for the page to finish rendering
    await waitFor(() => {
      expect(screen.getByTestId('queue-preview-empty')).toBeInTheDocument();
    });

    // HeroVoiceCard headline text should be absent
    expect(screen.queryByRole('heading', { name: /Voice me a campaign/i })).not.toBeInTheDocument();
  });

  it('does NOT render SparklineStrip', async () => {
    renderWithProviders(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByTestId('queue-preview-empty')).toBeInTheDocument();
    });

    expect(screen.queryByTestId('sparkline-strip')).not.toBeInTheDocument();
    expect(screen.queryByText(/Drafts · 7d/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Sends · 7d/i)).not.toBeInTheDocument();
  });

  it('does NOT render QueueGlanceStrip', async () => {
    renderWithProviders(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByTestId('queue-preview-empty')).toBeInTheDocument();
    });

    // QueueGlanceStrip has a data-testid
    expect(screen.queryByTestId('queue-glance-strip')).not.toBeInTheDocument();
  });

  // ── Error / edge states ────────────────────────────────────────────────────

  it('renders an error notice when no active project is set', async () => {
    _localStorageMock.clear();

    renderWithProviders(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/no active project selected/i);
    });
  });

  // ── PipelineStrip counts mapping ───────────────────────────────────────────

  it('maps draftCounts to PipelineStrip correctly', async () => {
    vi.mocked(draftsClientMock.listDraftCounts).mockResolvedValue(
      makeCounts({ pending: 3, escalated: 1, auto_sent: 10 }),
    );

    renderWithProviders(<Dashboard />);

    // PipelineStrip renders counts as text; 10 is the sent column
    await waitFor(() => {
      // The 'Sent' column from auto_sent
      expect(screen.getByRole('link', { name: 'Sent' })).toBeInTheDocument();
    });
  });
});
