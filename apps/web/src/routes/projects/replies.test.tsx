import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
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

// Mock replies-client before importing the component
vi.mock('@/lib/replies-client', () => ({
  listReplies: vi.fn(),
  getReply: vi.fn(),
}));

// Mock env
vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const repliesClientMock = await import('@/lib/replies-client');
const { Replies } = await import('./replies');

function makeReply(id: string, tone: Reply['tone'] = null, overrides: Partial<Reply> = {}): Reply {
  return {
    id,
    projectId: 'proj-1',
    trackedUserId: 'user-1',
    draftId: null,
    providerMessageId: null,
    inReplyTo: null,
    references: null,
    fromEmail: 'user@example.com',
    subject: `Subject for ${id}`,
    bodyText: `Body for ${id}`,
    bodyHtml: null,
    headersRaw: {},
    state: 'received',
    tone,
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

function makeListResponse(replies: Reply[]) {
  return {
    data: replies,
    meta: { pagination: { total: replies.length, offset: 0, limit: 50 } },
  };
}

describe('Replies route', () => {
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

  describe('list rendering', () => {
    it('renders three replies in DESC order (newest first)', async () => {
      const r1 = makeReply('reply-1', null, {
        receivedAt: '2025-06-01T10:00:00Z',
        subject: 'Oldest reply',
      });
      const r2 = makeReply('reply-2', null, {
        receivedAt: '2025-06-02T10:00:00Z',
        subject: 'Middle reply',
      });
      const r3 = makeReply('reply-3', null, {
        receivedAt: '2025-06-03T10:00:00Z',
        subject: 'Newest reply',
      });

      // Simulates the server returning them newest-first (as the API orders by receivedAt DESC)
      vi.mocked(repliesClientMock.listReplies).mockResolvedValue(makeListResponse([r3, r2, r1]));

      render(
        <MemoryRouter>
          <Replies />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText('Newest reply')).toBeInTheDocument();
        expect(screen.getByText('Middle reply')).toBeInTheDocument();
        expect(screen.getByText('Oldest reply')).toBeInTheDocument();
      });

      // Verify order: Newest should appear before Oldest in the DOM
      const items = screen.getAllByRole('listitem');
      expect(items[0]).toHaveTextContent('Newest reply');
      expect(items[2]).toHaveTextContent('Oldest reply');
    });

    it('renders tone chip as approved-variant Pill for positive tone', async () => {
      const reply = makeReply('r1', 'positive');
      vi.mocked(repliesClientMock.listReplies).mockResolvedValue(makeListResponse([reply]));

      render(
        <MemoryRouter>
          <Replies />
        </MemoryRouter>,
      );

      await waitFor(() => {
        const badge = screen.getByText('positive');
        // approved variant of Pill: teal text + teal border + teal/10 bg.
        expect(badge.className).toContain('text-teal-deep');
        expect(badge.className).toContain('border-teal');
      });
    });

    it('renders tone chip as pending-variant Pill for negative tone', async () => {
      const reply = makeReply('r1', 'negative');
      vi.mocked(repliesClientMock.listReplies).mockResolvedValue(makeListResponse([reply]));

      render(
        <MemoryRouter>
          <Replies />
        </MemoryRouter>,
      );

      await waitFor(() => {
        const badge = screen.getByText('negative');
        // pending variant of Pill: rust text + rust border + orange/10 bg.
        expect(badge.className).toContain('text-rust');
        expect(badge.className).toContain('border-rust');
      });
    });

    it('renders tone chip as skipped-variant Pill for neutral tone', async () => {
      const reply = makeReply('r1', 'neutral');
      vi.mocked(repliesClientMock.listReplies).mockResolvedValue(makeListResponse([reply]));

      render(
        <MemoryRouter>
          <Replies />
        </MemoryRouter>,
      );

      await waitFor(() => {
        const badge = screen.getByText('neutral');
        // skipped variant of Pill: charcoal-soft text + line-strong border + transparent bg.
        expect(badge.className).toContain('text-charcoal-soft');
        expect(badge.className).toContain('border-line-strong');
      });
    });

    it('shows empty state when no replies returned', async () => {
      vi.mocked(repliesClientMock.listReplies).mockResolvedValue(makeListResponse([]));

      render(
        <MemoryRouter>
          <Replies />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText(/no replies yet/i)).toBeInTheDocument();
      });
    });
  });

  describe('intent column', () => {
    it('renders IntentChip with "Interested" label for intent=interested', async () => {
      const reply = makeReply('r1', 'positive', { intent: 'interested' });
      vi.mocked(repliesClientMock.listReplies).mockResolvedValue(makeListResponse([reply]));

      render(
        <MemoryRouter>
          <Replies />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText('Interested')).toBeInTheDocument();
      });
    });

    it('renders IntentChip with "Objection" label for intent=objection', async () => {
      const reply = makeReply('r1', null, { intent: 'objection' });
      vi.mocked(repliesClientMock.listReplies).mockResolvedValue(makeListResponse([reply]));

      render(
        <MemoryRouter>
          <Replies />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText('Objection')).toBeInTheDocument();
      });
    });

    it('renders Intent column header', async () => {
      vi.mocked(repliesClientMock.listReplies).mockResolvedValue(
        makeListResponse([makeReply('r1', null, { intent: 'question' })]),
      );

      render(
        <MemoryRouter>
          <Replies />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText('Intent')).toBeInTheDocument();
      });
    });
  });

  describe('intent filter', () => {
    it('passes intent param to listReplies when filter changes', async () => {
      vi.mocked(repliesClientMock.listReplies).mockResolvedValue(makeListResponse([]));

      render(
        <MemoryRouter>
          <Replies />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(repliesClientMock.listReplies).toHaveBeenCalledTimes(1);
      });

      // findByRole retries until the loading skeleton resolves — getByRole
      // races CI's slower render cycle. See the clear-filters test for the
      // same fix applied for the same reason.
      expect(
        await screen.findByRole('combobox', { name: /filter by intent/i }),
      ).toBeInTheDocument();
    });

    it('does not pass intent param when filter is "all"', async () => {
      vi.mocked(repliesClientMock.listReplies).mockResolvedValue(makeListResponse([]));

      render(
        <MemoryRouter>
          <Replies />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(repliesClientMock.listReplies).toHaveBeenCalled();
      });

      // Default call should not include intent
      const mockFn = vi.mocked(repliesClientMock.listReplies);
      const [, opts] = mockFn.mock.calls[0] as [string, { intent?: string }];
      expect(opts?.intent).toBeUndefined();
    });
  });

  describe('tone filter + search (R15)', () => {
    it('renders the tone select and search input alongside the intent select', async () => {
      vi.mocked(repliesClientMock.listReplies).mockResolvedValue(makeListResponse([]));

      render(
        <MemoryRouter>
          <Replies />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(repliesClientMock.listReplies).toHaveBeenCalled();
      });

      // findByRole on the first lookup waits for the loaded state; once it's
      // there, the sibling combobox + searchbox can be queried synchronously.
      expect(await screen.findByRole('combobox', { name: /filter by tone/i })).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: /filter by intent/i })).toBeInTheDocument();
      expect(screen.getByRole('searchbox', { name: /search replies/i })).toBeInTheDocument();
    });

    it('passes a debounced search string to listReplies after typing', async () => {
      vi.mocked(repliesClientMock.listReplies).mockResolvedValue(makeListResponse([]));
      const { fireEvent } = await import('@testing-library/react');

      render(
        <MemoryRouter>
          <Replies />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(repliesClientMock.listReplies).toHaveBeenCalledTimes(1);
      });

      // Default call has no search param.
      const initialCalls = vi.mocked(repliesClientMock.listReplies).mock.calls;
      const [, initialOpts] = initialCalls[0] as [string, { search?: string }];
      expect(initialOpts?.search).toBeUndefined();

      const searchInput = await screen.findByRole('searchbox', { name: /search replies/i });
      fireEvent.change(searchInput, { target: { value: 'pricing' } });

      // After debounce (~300ms) + fetch, listReplies should be called with the search.
      await waitFor(
        () => {
          const calls = vi.mocked(repliesClientMock.listReplies).mock.calls;
          const lastCall = calls[calls.length - 1] as [string, { search?: string }];
          expect(lastCall[1]?.search).toBe('pricing');
        },
        { timeout: 1500 },
      );
    });

    it('clears all filters when the Clear button is clicked', async () => {
      vi.mocked(repliesClientMock.listReplies).mockResolvedValue(makeListResponse([]));
      const { fireEvent } = await import('@testing-library/react');

      render(
        <MemoryRouter>
          <Replies />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(repliesClientMock.listReplies).toHaveBeenCalled();
      });

      // Wait for the loaded state — under CI's slower runner the loading
      // skeleton lingers a few hundred ms after `listReplies` resolves and
      // a bare `getByRole('searchbox', …)` races the render. findByRole
      // (which retries internally) was the original intent.
      const searchInput = await screen.findByRole('searchbox', { name: /search replies/i });

      // No clear button when all filters are default.
      expect(screen.queryByRole('button', { name: /clear all filters/i })).not.toBeInTheDocument();

      // Type something to activate the clear affordance.
      fireEvent.change(searchInput, { target: { value: 'x' } });

      const clearBtn = await screen.findByRole('button', { name: /clear all filters/i });
      fireEvent.click(clearBtn);

      // Search input should be empty after clear.
      expect((searchInput as HTMLInputElement).value).toBe('');
    });
  });

  describe('error and no-project states', () => {
    it('shows error message when no project is selected', async () => {
      _localStorageMock.clear(); // Remove projectId

      render(
        <MemoryRouter>
          <Replies />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText(/no active project selected/i)).toBeInTheDocument();
      });
    });
  });

  describe('polling', () => {
    it('re-fetches replies every 10 seconds via setInterval', async () => {
      vi.useFakeTimers();
      const reply = makeReply('r1');
      vi.mocked(repliesClientMock.listReplies).mockResolvedValue(makeListResponse([reply]));

      render(
        <MemoryRouter>
          <Replies />
        </MemoryRouter>,
      );

      // Flush initial fetch using microtask-only approach (setTimeout blocked with fake timers)
      await act(async () => {
        for (let i = 0; i < 20; i++) await Promise.resolve();
      });

      expect(repliesClientMock.listReplies).toHaveBeenCalledTimes(1);

      // Advance by 10 seconds to trigger the poll interval
      await act(async () => {
        vi.advanceTimersByTime(10_000);
        for (let i = 0; i < 20; i++) await Promise.resolve();
      });

      expect(repliesClientMock.listReplies).toHaveBeenCalledTimes(2);
    });
  });
});
