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
const { listDrafts, approveDraft, editDraft, postponeDraft, skipDraft } =
  await import('./drafts-client');

const API = 'http://localhost:4730/api';

function makeDraft(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'draft-1',
    projectId: 'proj-1',
    trackedUserId: 'user-1',
    triggerRule: 'welcome',
    status: 'pending',
    subject: 'Hello',
    bodyHtml: '<p>Hi</p>',
    bodyText: 'Hi',
    ctaText: null,
    ctaUrl: null,
    reasoning: null,
    confidence: null,
    escalateToHuman: false,
    escalationReason: null,
    deadlineAt: '2025-01-01T12:00:00Z',
    sentAt: null,
    editedAt: null,
    postponedAt: null,
    skippedAt: null,
    createdAt: '2025-01-01T09:00:00Z',
    updatedAt: '2025-01-01T09:00:00Z',
    ...overrides,
  };
}

function makeOkSingleResponse(data: unknown) {
  return new Response(JSON.stringify({ data }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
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

function makeErrorResponse(errors: Array<{ code: string; message: string }>, status = 400) {
  return new Response(JSON.stringify({ errors }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('drafts-client', () => {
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

  describe('Bearer token attachment', () => {
    it('attaches Authorization: Bearer header when token exists in localStorage', async () => {
      localStorageMock.setItem('arm.token', 'my-jwt-token');
      fetchMock.mockResolvedValueOnce(makeOkSingleResponse(makeDraft()));
      await approveDraft('draft-1');

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const headers = init.headers as Record<string, string>;
      expect(headers['Authorization']).toBe('Bearer my-jwt-token');
    });

    it('sends no Authorization header when no token is stored', async () => {
      fetchMock.mockResolvedValueOnce(makeOkListResponse([makeDraft()]));
      await listDrafts('proj-1', { status: 'pending', limit: 50 });

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const headers = init.headers as Record<string, string>;
      expect(headers['Authorization']).toBeUndefined();
    });
  });

  describe('listDrafts()', () => {
    it('fetches GET /projects/:id/drafts with query params', async () => {
      fetchMock.mockResolvedValueOnce(makeOkListResponse([makeDraft()]));
      const result = await listDrafts('proj-1', { status: 'pending', offset: 0, limit: 50 });

      const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toContain('/projects/proj-1/drafts');
      expect(url).toContain('status=pending');
      expect(url).toContain('offset=0');
      expect(url).toContain('limit=50');
      expect(result.data).toHaveLength(1);
      expect(result.meta.pagination.total).toBe(1);
    });

    it('returns {data, meta} envelope for list', async () => {
      const draft = makeDraft();
      fetchMock.mockResolvedValueOnce(makeOkListResponse([draft], 5));
      const result = await listDrafts('proj-1', {});

      expect(result.data[0]).toMatchObject({ id: 'draft-1' });
      expect(result.meta.pagination).toMatchObject({ total: 5, offset: 0, limit: 50 });
    });

    it('throws Error from error envelope on 4xx', async () => {
      fetchMock.mockResolvedValueOnce(
        makeErrorResponse([{ code: 'NOT_FOUND', message: 'Project not found' }], 404),
      );
      await expect(listDrafts('bad-proj', {})).rejects.toThrow('Project not found');
    });
  });

  describe('approveDraft()', () => {
    it('sends POST to /drafts/:id/approve and returns draft', async () => {
      const draft = makeDraft({ status: 'approved' });
      fetchMock.mockResolvedValueOnce(makeOkSingleResponse(draft));
      const result = await approveDraft('draft-1');

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${API}/drafts/draft-1/approve`);
      expect(init.method).toBe('POST');
      expect(result.status).toBe('approved');
    });

    it('throws on 422 with error envelope', async () => {
      fetchMock.mockResolvedValueOnce(
        makeErrorResponse(
          [{ code: 'INVALID_TRANSITION', message: 'Cannot approve a skipped draft' }],
          422,
        ),
      );
      await expect(approveDraft('draft-1')).rejects.toThrow('Cannot approve a skipped draft');
    });
  });

  describe('editDraft()', () => {
    it('sends PATCH to /drafts/:id with body and returns updated draft', async () => {
      const draft = makeDraft({ status: 'edited', subject: 'New subject' });
      fetchMock.mockResolvedValueOnce(makeOkSingleResponse(draft));
      const result = await editDraft('draft-1', { subject: 'New subject', bodyText: 'New body' });

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${API}/drafts/draft-1`);
      expect(init.method).toBe('PATCH');
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      expect(body).toMatchObject({ subject: 'New subject', bodyText: 'New body' });
      expect(result.subject).toBe('New subject');
    });

    it('throws on 4xx with error envelope', async () => {
      fetchMock.mockResolvedValueOnce(
        makeErrorResponse([{ code: 'NOT_FOUND', message: 'Draft not found' }], 404),
      );
      await expect(editDraft('bad-id', {})).rejects.toThrow('Draft not found');
    });
  });

  describe('postponeDraft()', () => {
    it('sends POST to /drafts/:id/postpone with hours body', async () => {
      const draft = makeDraft({ status: 'postponed' });
      fetchMock.mockResolvedValueOnce(makeOkSingleResponse(draft));
      await postponeDraft('draft-1', 4);

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${API}/drafts/draft-1/postpone`);
      expect(init.method).toBe('POST');
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      expect(body).toEqual({ hours: 4 });
    });

    it('throws on 4xx with HTTP status fallback when no error body', async () => {
      fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
      await expect(postponeDraft('draft-1', 1)).rejects.toThrow('HTTP 503');
    });
  });

  describe('skipDraft()', () => {
    it('sends POST to /drafts/:id/skip and returns updated draft', async () => {
      const draft = makeDraft({ status: 'skipped' });
      fetchMock.mockResolvedValueOnce(makeOkSingleResponse(draft));
      const result = await skipDraft('draft-1');

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${API}/drafts/draft-1/skip`);
      expect(init.method).toBe('POST');
      expect(result.status).toBe('skipped');
    });
  });

  describe('4xx error envelope shape', () => {
    it('extracts first error message from errors array', async () => {
      fetchMock.mockResolvedValueOnce(
        makeErrorResponse(
          [
            { code: 'FORBIDDEN', message: 'Access denied' },
            { code: 'OTHER', message: 'Secondary error' },
          ],
          403,
        ),
      );
      await expect(approveDraft('draft-1')).rejects.toThrow('Access denied');
    });

    it('falls back to HTTP status string when body is not parseable JSON', async () => {
      fetchMock.mockResolvedValueOnce(
        new Response('not json', { status: 500, headers: { 'Content-Type': 'text/plain' } }),
      );
      await expect(approveDraft('draft-1')).rejects.toThrow('HTTP 500');
    });
  });
});
