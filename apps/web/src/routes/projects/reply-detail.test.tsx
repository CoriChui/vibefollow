import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { Reply, DraftExcerpt } from '@/lib/replies-client';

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

// Mock chat-context so ReplyDetail renders without ChatContextProvider
vi.mock('@/lib/chat-context', () => ({
  useChatContext: () => [{ kind: 'none' }, vi.fn()],
}));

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
const { ReplyDetail } = await import('./reply-detail');

function makeReply(overrides: Partial<Reply> = {}): Reply {
  return {
    id: 'reply-1',
    projectId: 'proj-1',
    trackedUserId: 'user-1',
    draftId: 'draft-1',
    providerMessageId: null,
    inReplyTo: null,
    references: null,
    fromEmail: 'user@example.com',
    subject: 'Re: Hello World',
    bodyText: 'Thanks for the email! This is a longer reply body that should be fully visible.',
    bodyHtml: null,
    headersRaw: {},
    state: 'received',
    tone: 'positive',
    toneReasoning: 'The reply expresses gratitude.',
    analysedAt: '2025-06-01T12:01:00Z',
    receivedAt: '2025-06-01T12:00:00Z',
    createdAt: '2025-06-01T12:00:00Z',
    updatedAt: '2025-06-01T12:00:00Z',
    ...overrides,
  };
}

function makeDraftExcerpt(overrides: Partial<DraftExcerpt> = {}): DraftExcerpt {
  return {
    id: 'draft-1',
    subject: 'Hello World',
    bodyExcerpt: 'This is the draft body text, truncated to 160 chars.',
    ...overrides,
  };
}

function renderWithRoute(replyId = 'reply-1') {
  return render(
    <MemoryRouter initialEntries={[`/projects/replies/${replyId}`]}>
      <Routes>
        <Route path="/projects/replies/:id" element={<ReplyDetail />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('ReplyDetail route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');
  });

  afterEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  describe('renders body and draft excerpt', () => {
    it('shows reply body text', async () => {
      vi.mocked(repliesClientMock.getReply).mockResolvedValue({
        reply: makeReply(),
        draftExcerpt: makeDraftExcerpt(),
      });

      renderWithRoute();

      await waitFor(() => {
        expect(
          screen.getByText(
            'Thanks for the email! This is a longer reply body that should be fully visible.',
          ),
        ).toBeInTheDocument();
      });
    });

    it('shows linked draft excerpt when draftId is present', async () => {
      vi.mocked(repliesClientMock.getReply).mockResolvedValue({
        reply: makeReply({ draftId: 'draft-1' }),
        draftExcerpt: makeDraftExcerpt(),
      });

      renderWithRoute();

      await waitFor(() => {
        expect(screen.getByText('Hello World')).toBeInTheDocument();
        expect(
          screen.getByText('This is the draft body text, truncated to 160 chars.'),
        ).toBeInTheDocument();
      });
    });

    it('shows reply subject', async () => {
      vi.mocked(repliesClientMock.getReply).mockResolvedValue({
        reply: makeReply(),
        draftExcerpt: makeDraftExcerpt(),
      });

      renderWithRoute();

      await waitFor(() => {
        expect(screen.getByText('Re: Hello World')).toBeInTheDocument();
      });
    });
  });

  describe('handles draftId === null gracefully', () => {
    it('shows fallback message when draftExcerpt is null', async () => {
      vi.mocked(repliesClientMock.getReply).mockResolvedValue({
        reply: makeReply({ draftId: null }),
        draftExcerpt: null,
      });

      renderWithRoute();

      await waitFor(() => {
        expect(screen.getByText(/no linked draft found/i)).toBeInTheDocument();
      });
    });

    it('does not crash when draftExcerpt is null', async () => {
      vi.mocked(repliesClientMock.getReply).mockResolvedValue({
        reply: makeReply({ draftId: null }),
        draftExcerpt: null,
      });

      expect(() => renderWithRoute()).not.toThrow();

      await waitFor(() => {
        // Body still shows
        expect(
          screen.getByText(
            'Thanks for the email! This is a longer reply body that should be fully visible.',
          ),
        ).toBeInTheDocument();
      });
    });
  });

  describe('error state', () => {
    it('shows error message when API call fails', async () => {
      vi.mocked(repliesClientMock.getReply).mockRejectedValue(new Error('Reply not found'));

      renderWithRoute('bad-id');

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent('Reply not found');
      });
    });
  });
});
