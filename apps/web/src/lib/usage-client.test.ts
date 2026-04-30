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

const { getMonthlyUsage } = await import('./usage-client');

const _API = 'http://localhost:4730/api';

function makeUsage(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'usage-1',
    projectId: 'proj-1',
    yearMonth: '2025-06',
    emailsSent: 120,
    draftsQueued: 150,
    repliesReceived: 42,
    recomputedAt: '2025-06-15T10:00:00Z',
    ...overrides,
  };
}

function makeOkSingleResponse(data: unknown) {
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

describe('usage-client', () => {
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
    it('attaches Authorization: Bearer header when token exists', async () => {
      localStorageMock.setItem('arm.token', 'my-token');
      fetchMock.mockResolvedValueOnce(makeOkSingleResponse(makeUsage()));
      await getMonthlyUsage('proj-1');

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const headers = init.headers as Record<string, string>;
      expect(headers['Authorization']).toBe('Bearer my-token');
    });

    it('sends no Authorization header when no token stored', async () => {
      fetchMock.mockResolvedValueOnce(makeOkSingleResponse(makeUsage()));
      await getMonthlyUsage('proj-1');

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const headers = init.headers as Record<string, string>;
      expect(headers['Authorization']).toBeUndefined();
    });
  });

  describe('getMonthlyUsage()', () => {
    it('fetches GET /projects/:id/usage and returns unwrapped data', async () => {
      const usage = makeUsage();
      fetchMock.mockResolvedValueOnce(makeOkSingleResponse(usage));
      const result = await getMonthlyUsage('proj-1');

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toContain('/projects/proj-1/usage');
      expect(init.method).toBe('GET');
      expect(result.yearMonth).toBe('2025-06');
      expect(result.repliesReceived).toBe(42);
      expect(result.emailsSent).toBe(120);
      expect(result.draftsQueued).toBe(150);
    });

    it('appends yearMonth query param when provided', async () => {
      fetchMock.mockResolvedValueOnce(makeOkSingleResponse(makeUsage({ yearMonth: '2025-05' })));
      await getMonthlyUsage('proj-1', '2025-05');

      const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toContain('yearMonth=2025-05');
    });

    it('does not append yearMonth param when not provided', async () => {
      fetchMock.mockResolvedValueOnce(makeOkSingleResponse(makeUsage()));
      await getMonthlyUsage('proj-1');

      const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).not.toContain('yearMonth');
    });

    it('throws error message from error envelope on 4xx', async () => {
      fetchMock.mockResolvedValueOnce(
        makeErrorResponse([{ code: 'NOT_FOUND', message: 'Project not found' }], 404),
      );
      await expect(getMonthlyUsage('bad-proj')).rejects.toThrow('Project not found');
    });

    it('falls back to HTTP status string when body is not parseable JSON', async () => {
      fetchMock.mockResolvedValueOnce(
        new Response('not json', { status: 500, headers: { 'Content-Type': 'text/plain' } }),
      );
      await expect(getMonthlyUsage('proj-1')).rejects.toThrow('HTTP 500');
    });
  });
});
