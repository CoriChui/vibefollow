import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { PinnedCardsColumn } from './pinned-cards-column';
import type { Reply } from '@/lib/replies-client';

const listDrafts = vi.fn();
const listReplies = vi.fn();

vi.mock('@/lib/drafts-client', () => ({
  listDrafts: (...args: unknown[]) => listDrafts(...args),
}));
vi.mock('@/lib/replies-client', () => ({
  listReplies: (...args: unknown[]) => listReplies(...args),
}));

function emptyEnvelope(total: number) {
  return { data: [], meta: { pagination: { total, offset: 0, limit: 1 } } };
}

function fakeReply(overrides: Partial<Reply> = {}): Reply {
  return {
    id: overrides.id ?? 'r-1',
    projectId: 'p-1',
    trackedUserId: 'u-1',
    draftId: null,
    providerMessageId: null,
    inReplyTo: null,
    references: null,
    fromEmail: 'jane@acme.io',
    subject: 'Re: trial',
    bodyText: 'Thanks!',
    bodyHtml: null,
    headersRaw: {},
    state: 'analysed',
    tone: overrides.tone ?? 'positive',
    toneReasoning: null,
    intent: null,
    extractedData: null,
    latestReplyDraft: null,
    analysedAt: '2026-05-21T10:00:00Z',
    receivedAt: overrides.receivedAt ?? '2026-05-21T10:00:00Z',
    createdAt: '2026-05-21T10:00:00Z',
    updatedAt: '2026-05-21T10:00:00Z',
    ...overrides,
  };
}

describe('PinnedCardsColumn', () => {
  beforeEach(() => {
    listDrafts.mockReset();
    listReplies.mockReset();
  });

  it('renders pending/auto-sent counts and recent replies', async () => {
    listDrafts.mockImplementation((_pid: string, opts: { status?: string }) => {
      if (opts.status === 'pending') return Promise.resolve(emptyEnvelope(7));
      if (opts.status === 'auto_sent') return Promise.resolve(emptyEnvelope(42));
      return Promise.resolve(emptyEnvelope(0));
    });
    listReplies.mockResolvedValue({
      data: [fakeReply({ id: 'r-1', fromEmail: 'jane@acme.io' })],
      meta: { pagination: { total: 1, offset: 0, limit: 3 } },
    });

    render(
      <MemoryRouter>
        <PinnedCardsColumn projectId="p-1" />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('7')).toBeTruthy();
      expect(screen.getByText('42')).toBeTruthy();
      expect(screen.getByText('jane@acme.io')).toBeTruthy();
    });
  });

  it('shows an empty-state line when there are no replies', async () => {
    listDrafts.mockResolvedValue(emptyEnvelope(0));
    listReplies.mockResolvedValue({
      data: [],
      meta: { pagination: { total: 0, offset: 0, limit: 3 } },
    });

    render(
      <MemoryRouter>
        <PinnedCardsColumn projectId="p-1" />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/No replies yet/)).toBeTruthy();
    });
  });

  it('shows error copy when a slot fetch fails', async () => {
    listDrafts.mockImplementation((_pid: string, opts: { status?: string }) => {
      if (opts.status === 'pending') return Promise.reject(new Error('boom'));
      return Promise.resolve(emptyEnvelope(0));
    });
    listReplies.mockResolvedValue({
      data: [],
      meta: { pagination: { total: 0, offset: 0, limit: 3 } },
    });

    render(
      <MemoryRouter>
        <PinnedCardsColumn projectId="p-1" />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('boom')).toBeTruthy();
    });
  });
});
