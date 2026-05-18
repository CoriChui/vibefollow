import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { Reply, DraftExcerpt, ReplyDraftSummary } from '@/lib/replies-client';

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

// Mock api-replies for draft action functions
vi.mock('@/lib/api-replies', () => ({
  approveReplyDraft: vi.fn().mockResolvedValue({ status: 'approved' }),
  skipReplyDraft: vi.fn().mockResolvedValue({ status: 'skipped' }),
  editReplyDraft: vi
    .fn()
    .mockResolvedValue({ id: 'new-draft', bodyText: 'edited', status: 'pending' }),
  regenerateReplyDraft: vi
    .fn()
    .mockResolvedValue({ id: 'new-draft', bodyText: 'regenerated', status: 'pending' }),
}));

// Mock env
vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const repliesClientMock = await import('@/lib/replies-client');
const apiRepliesMock = await import('@/lib/api-replies');
const { ReplyDetail } = await import('./reply-detail');

function makeReplyDraftSummary(overrides: Partial<ReplyDraftSummary> = {}): ReplyDraftSummary {
  return {
    id: 'rdraft-1',
    bodyText: 'Hi! We would be happy to schedule a demo.',
    bodyHtml: null,
    status: 'pending',
    generatedAt: '2025-06-01T12:05:00Z',
    approvedAt: null,
    providerMessageId: null,
    ...overrides,
  };
}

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
    intent: null,
    extractedData: null,
    latestReplyDraft: null,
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
        latestReplyDraft: null,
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
        latestReplyDraft: null,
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
        latestReplyDraft: null,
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
        latestReplyDraft: null,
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
        latestReplyDraft: null,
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

  describe('back link (M2 mobile)', () => {
    it('renders a Back-to-replies link with an accessible aria-label', async () => {
      // M2 §5.3: the back affordance is the primary way out of a single-pane
      // reply-detail at <md. Asserting the route + label so future styling
      // tweaks can't accidentally drop the link.
      vi.mocked(repliesClientMock.getReply).mockResolvedValue({
        reply: makeReply(),
        draftExcerpt: makeDraftExcerpt(),
        latestReplyDraft: null,
      });

      renderWithRoute();

      const backLink = await screen.findByRole('link', { name: /back to replies/i });
      expect(backLink.getAttribute('href')).toBe('/projects/replies');
    });
  });

  describe('intent chip', () => {
    it("renders 'Interested' chip when intent='interested'", async () => {
      vi.mocked(repliesClientMock.getReply).mockResolvedValue({
        reply: makeReply({ intent: 'interested' }),
        draftExcerpt: null,
        latestReplyDraft: null,
      });

      renderWithRoute();

      await waitFor(() => {
        expect(screen.getByText('Interested')).toBeInTheDocument();
      });
    });

    it("renders 'Unsubscribe' chip when intent='unsubscribe_intent'", async () => {
      vi.mocked(repliesClientMock.getReply).mockResolvedValue({
        reply: makeReply({ intent: 'unsubscribe_intent' }),
        draftExcerpt: null,
        latestReplyDraft: null,
      });

      renderWithRoute();

      await waitFor(() => {
        expect(screen.getByText('Unsubscribe')).toBeInTheDocument();
      });
    });

    it("renders 'Meeting request' chip when intent='meeting_request'", async () => {
      vi.mocked(repliesClientMock.getReply).mockResolvedValue({
        reply: makeReply({ intent: 'meeting_request' }),
        draftExcerpt: null,
        latestReplyDraft: null,
      });

      renderWithRoute();

      await waitFor(() => {
        expect(screen.getByText('Meeting request')).toBeInTheDocument();
      });
    });
  });

  describe('extracted data card', () => {
    it('renders meeting proposals from extractedData', async () => {
      vi.mocked(repliesClientMock.getReply).mockResolvedValue({
        reply: makeReply({
          intent: 'meeting_request',
          extractedData: {
            meetingProposals: ['Friday at 3pm'],
            requestedFeatures: ['API access'],
          },
        }),
        draftExcerpt: null,
        latestReplyDraft: null,
      });

      renderWithRoute();

      await waitFor(() => {
        expect(screen.getByText('Friday at 3pm')).toBeInTheDocument();
        expect(screen.getByText('API access')).toBeInTheDocument();
      });
    });

    it('renders extracted data card when intent is set (even with null extractedData)', async () => {
      vi.mocked(repliesClientMock.getReply).mockResolvedValue({
        reply: makeReply({ intent: 'question', extractedData: null }),
        draftExcerpt: null,
        latestReplyDraft: null,
      });

      renderWithRoute();

      await waitFor(() => {
        expect(screen.getByText(/no structured data extracted/i)).toBeInTheDocument();
      });
    });
  });

  describe('ReplyDraftPreview integration', () => {
    it('renders auto-suppressed banner when intent=unsubscribe_intent', async () => {
      vi.mocked(repliesClientMock.getReply).mockResolvedValue({
        reply: makeReply({ intent: 'unsubscribe_intent' }),
        draftExcerpt: null,
        latestReplyDraft: null,
      });

      renderWithRoute();

      await waitFor(() => {
        expect(screen.getByText(/auto-suppressed; no reply suggested/i)).toBeInTheDocument();
      });
    });

    it('renders out-of-office banner when intent=out_of_office', async () => {
      vi.mocked(repliesClientMock.getReply).mockResolvedValue({
        reply: makeReply({ intent: 'out_of_office' }),
        draftExcerpt: null,
        latestReplyDraft: null,
      });

      renderWithRoute();

      await waitFor(() => {
        expect(screen.getByText(/user out of office; re-evaluate later/i)).toBeInTheDocument();
      });
    });

    it('renders Approve & Send button when pending draft is present', async () => {
      vi.mocked(repliesClientMock.getReply).mockResolvedValue({
        reply: makeReply({
          intent: 'interested',
          latestReplyDraft: makeReplyDraftSummary({ status: 'pending' }),
        }),
        draftExcerpt: null,
        latestReplyDraft: null,
      });

      renderWithRoute();

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /approve and send/i })).toBeInTheDocument();
      });
    });

    it('[Approve & Send] click calls approveReplyDraft', async () => {
      vi.mocked(repliesClientMock.getReply).mockResolvedValue({
        reply: makeReply({
          intent: 'interested',
          latestReplyDraft: makeReplyDraftSummary({ status: 'pending' }),
        }),
        draftExcerpt: null,
        latestReplyDraft: null,
      });

      renderWithRoute();

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /approve and send/i })).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: /approve and send/i }));

      await waitFor(() => {
        expect(vi.mocked(apiRepliesMock.approveReplyDraft)).toHaveBeenCalledWith(
          'proj-1',
          'reply-1',
          'rdraft-1',
        );
      });
    });

    it('[Skip] click calls skipReplyDraft', async () => {
      vi.mocked(repliesClientMock.getReply).mockResolvedValue({
        reply: makeReply({
          intent: 'interested',
          latestReplyDraft: makeReplyDraftSummary({ status: 'pending' }),
        }),
        draftExcerpt: null,
        latestReplyDraft: null,
      });

      renderWithRoute();

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /skip draft/i })).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: /skip draft/i }));

      await waitFor(() => {
        expect(vi.mocked(apiRepliesMock.skipReplyDraft)).toHaveBeenCalledWith(
          'proj-1',
          'reply-1',
          'rdraft-1',
        );
      });
    });

    it('[Edit] → textarea prefilled → [Save] calls editReplyDraft', async () => {
      vi.mocked(repliesClientMock.getReply).mockResolvedValue({
        reply: makeReply({
          intent: 'interested',
          latestReplyDraft: makeReplyDraftSummary({ status: 'pending' }),
        }),
        draftExcerpt: null,
        latestReplyDraft: null,
      });

      renderWithRoute();

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /edit draft/i })).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: /edit draft/i }));

      const textarea = screen.getByRole('textbox', { name: /edit draft body/i });
      expect((textarea as HTMLTextAreaElement).value).toBe(
        'Hi! We would be happy to schedule a demo.',
      );

      fireEvent.change(textarea, { target: { value: 'New body text' } });
      fireEvent.click(screen.getByRole('button', { name: /save draft/i }));

      await waitFor(() => {
        expect(vi.mocked(apiRepliesMock.editReplyDraft)).toHaveBeenCalledWith(
          'proj-1',
          'reply-1',
          'rdraft-1',
          'New body text',
        );
      });
    });
  });
});
