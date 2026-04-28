import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock import.meta.env before importing the module under test
vi.mock('./env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

// Mock localStorage
const localStorageMock = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => {
      store[key] = value;
    },
    removeItem: (key: string) => {
      delete store[key];
    },
    clear: () => {
      store = {};
    },
  };
})();

vi.stubGlobal('localStorage', localStorageMock);

// Dynamically import after mocks
const { listReplies, getReply } = await import('./replies-client');

const API = 'http://localhost:4730/api';

function makeReply(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'reply-1',
    projectId: 'proj-1',
    trackedUserId: 'user-1',
    draftId: 'draft-1',
    providerMessageId: 'msg-abc',
    inReplyTo: null,
    references: null,
    fromEmail: 'user@example.com',
    subject: 'Re: Hello',
    bodyText: 'Thanks!',
    bodyHtml: null,
    headersRaw: {},
    state: 'received',
    tone: null,
    toneReasoning: null,
    analysedAt: null,
    receivedAt: '2025-01-01T10:00:00Z',
    createdAt: '2025-01-01T09:00:00Z',
    updatedAt: '2025-01-01T09:00:00Z',
    ...overrides,
  };
}

function makeOkListResponse(data: unknown[], total = 1) {
  return new Response(
    JSON.stringify({
      data,
      meta: { pagination: { total, offset: 0, limit: 50 } },
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    },
  );
}

function makeOkEnvelopeResponse(data: unknown) {
  return new Response(JSON.stringify({ data }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeErrorResponse(errors: Array<{ code: string; message: string }>, status = 400) {
  return new Response(JSON.stringify({ errors }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('replies-client', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    localStorageMock.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.stubGlobal('localStorage', localStorageMock);
  });

  describe('Authorization header', () => {
    it('sends Authorization: Bearer header when token exists in localStorage', async () => {
      localStorageMock.setItem('arm.token', 'my-jwt-token');
      fetchMock.mockResolvedValueOnce(makeOkListResponse([makeReply()]));
      await listReplies('proj-1');

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const headers = init.headers as Record<string, string>;
      expect(headers['Authorization']).toBe('Bearer my-jwt-token');
    });

    it('sends no Authorization header when no token is stored', async () => {
      fetchMock.mockResolvedValueOnce(makeOkListResponse([makeReply()]));
      await listReplies('proj-1');

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const headers = init.headers as Record<string, string>;
      expect(headers['Authorization']).toBeUndefined();
    });
  });

  describe('listReplies()', () => {
    it('fetches GET /projects/:id/replies', async () => {
      fetchMock.mockResolvedValueOnce(makeOkListResponse([makeReply()]));
      await listReplies('proj-1');

      const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toContain('/projects/proj-1/replies');
    });

    it('serialises tone query param', async () => {
      fetchMock.mockResolvedValueOnce(makeOkListResponse([makeReply({ tone: 'positive' })]));
      await listReplies('proj-1', { tone: 'positive' });

      const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toContain('tone=positive');
    });

    it('serialises offset and limit query params', async () => {
      fetchMock.mockResolvedValueOnce(makeOkListResponse([makeReply()]));
      await listReplies('proj-1', { offset: 10, limit: 25 });

      const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toContain('offset=10');
      expect(url).toContain('limit=25');
    });

    it('returns {data, meta} envelope', async () => {
      const reply = makeReply();
      fetchMock.mockResolvedValueOnce(makeOkListResponse([reply], 3));
      const result = await listReplies('proj-1', {});

      expect(result.data[0]).toMatchObject({ id: 'reply-1' });
      expect(result.meta.pagination).toMatchObject({ total: 3, offset: 0, limit: 50 });
    });

    it('throws Error from error envelope on 4xx', async () => {
      fetchMock.mockResolvedValueOnce(
        makeErrorResponse([{ code: 'NOT_FOUND', message: 'Project not found' }], 404),
      );
      await expect(listReplies('bad-proj')).rejects.toThrow('Project not found');
    });

    it('throws HTTP status string when body is not parseable JSON', async () => {
      fetchMock.mockResolvedValueOnce(
        new Response('not json', { status: 500, headers: { 'Content-Type': 'text/plain' } }),
      );
      await expect(listReplies('proj-1')).rejects.toThrow('HTTP 500');
    });
  });

  describe('getReply()', () => {
    it('fetches GET /projects/:projectId/replies/:id', async () => {
      const detail = { reply: makeReply(), draftExcerpt: null };
      fetchMock.mockResolvedValueOnce(makeOkEnvelopeResponse(detail));
      await getReply('proj-1', 'reply-1');

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${API}/projects/proj-1/replies/reply-1`);
      expect(init.method).toBe('GET');
    });

    it('returns reply and draftExcerpt', async () => {
      const detail = {
        reply: makeReply(),
        draftExcerpt: { id: 'draft-1', subject: 'Hello', bodyExcerpt: 'Short excerpt' },
      };
      fetchMock.mockResolvedValueOnce(makeOkEnvelopeResponse(detail));
      const result = await getReply('proj-1', 'reply-1');

      expect(result.reply.id).toBe('reply-1');
      expect(result.draftExcerpt).not.toBeNull();
      expect(result.draftExcerpt?.subject).toBe('Hello');
    });

    it('throws on non-2xx response', async () => {
      fetchMock.mockResolvedValueOnce(
        makeErrorResponse([{ code: 'NOT_FOUND', message: 'Reply not found' }], 404),
      );
      await expect(getReply('proj-1', 'bad-id')).rejects.toThrow('Reply not found');
    });

    it('throws HTTP status string when body is not JSON', async () => {
      fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
      await expect(getReply('proj-1', 'reply-1')).rejects.toThrow('HTTP 503');
    });
  });
});
