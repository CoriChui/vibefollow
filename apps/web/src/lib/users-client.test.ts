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

const { listTrackedUsers } = await import('./users-client');

const _API = 'http://localhost:4730/api';

function makeUser(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'user-1',
    projectId: 'proj-1',
    externalId: 'ext-123',
    email: 'user@example.com',
    name: 'Alice',
    lifecycleStage: 'activated',
    metadata: {},
    unsubscribedAt: null,
    createdAt: '2025-01-01T09:00:00Z',
    updatedAt: '2025-01-01T09:00:00Z',
    ...overrides,
  };
}

function makeOkListResponse(data: unknown[], total = 1) {
  return new Response(
    JSON.stringify({
      data,
      meta: { pagination: { total, offset: 0, limit: 20 } },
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

describe('users-client', () => {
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
    it('attaches Authorization: Bearer header when token exists in localStorage', async () => {
      localStorageMock.setItem('arm.token', 'my-jwt-token');
      fetchMock.mockResolvedValueOnce(makeOkListResponse([makeUser()]));
      await listTrackedUsers('proj-1');

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const headers = init.headers as Record<string, string>;
      expect(headers['Authorization']).toBe('Bearer my-jwt-token');
    });

    it('sends no Authorization header when no token is stored', async () => {
      fetchMock.mockResolvedValueOnce(makeOkListResponse([makeUser()]));
      await listTrackedUsers('proj-1');

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const headers = init.headers as Record<string, string>;
      expect(headers['Authorization']).toBeUndefined();
    });
  });

  describe('listTrackedUsers()', () => {
    it('fetches GET /projects/:id/tracked-users', async () => {
      fetchMock.mockResolvedValueOnce(makeOkListResponse([makeUser()]));
      const result = await listTrackedUsers('proj-1');

      const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toContain('/projects/proj-1/tracked-users');
      expect(result.data).toHaveLength(1);
    });

    it('appends lifecycleStage query param when provided', async () => {
      fetchMock.mockResolvedValueOnce(makeOkListResponse([makeUser()]));
      await listTrackedUsers('proj-1', { lifecycleStage: 'at_risk' });

      const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toContain('lifecycleStage=at_risk');
    });

    it('appends offset and limit query params', async () => {
      fetchMock.mockResolvedValueOnce(makeOkListResponse([makeUser()]));
      await listTrackedUsers('proj-1', { offset: 20, limit: 10 });

      const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toContain('offset=20');
      expect(url).toContain('limit=10');
    });

    it('returns { data, meta } envelope', async () => {
      const user = makeUser();
      fetchMock.mockResolvedValueOnce(makeOkListResponse([user], 42));
      const result = await listTrackedUsers('proj-1');

      expect(result.data[0]).toMatchObject({ id: 'user-1' });
      expect(result.meta.pagination).toMatchObject({ total: 42, offset: 0, limit: 20 });
    });

    it('throws error message from error envelope on 4xx', async () => {
      fetchMock.mockResolvedValueOnce(
        makeErrorResponse([{ code: 'NOT_FOUND', message: 'Project not found' }], 404),
      );
      await expect(listTrackedUsers('bad-proj')).rejects.toThrow('Project not found');
    });

    it('falls back to HTTP status string when body is not parseable JSON', async () => {
      fetchMock.mockResolvedValueOnce(
        new Response('not json', { status: 500, headers: { 'Content-Type': 'text/plain' } }),
      );
      await expect(listTrackedUsers('proj-1')).rejects.toThrow('HTTP 500');
    });
  });
});
