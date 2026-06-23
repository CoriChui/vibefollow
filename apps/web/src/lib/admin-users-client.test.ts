import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { AdminUserRow, AdminUserDetail } from './admin-users-client';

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

const { listAdminUsers, getAdminUser } = await import('./admin-users-client');

const API = 'http://localhost:4730/api';

function makeRow(overrides: Partial<AdminUserRow> = {}): AdminUserRow {
  return {
    id: 'user-1',
    email: 'founder@example.com',
    name: 'Ada Founder',
    plan: 'trial',
    createdAt: '2026-01-01T09:00:00Z',
    lastLoginAt: '2026-01-02T09:00:00Z',
    authMethod: 'google',
    status: 'active',
    projectCount: 2,
    totalEvents: 100,
    totalDrafts: 40,
    totalSent: 25,
    viaDemo: false,
    ...overrides,
  };
}

function makeDetail(overrides: Partial<AdminUserDetail> = {}): AdminUserDetail {
  return {
    id: 'user-1',
    email: 'founder@example.com',
    name: 'Ada Founder',
    createdAt: '2026-01-01T09:00:00Z',
    lastLoginAt: '2026-01-02T09:00:00Z',
    plan: 'startup',
    planExpiresAt: null,
    status: 'active',
    authMethod: 'password',
    viaDemo: true,
    demoDomain: 'acme.io',
    projects: [
      {
        id: 'proj-1',
        name: 'Acme',
        homepageUrl: 'https://acme.io',
        status: 'active',
        onboardingCompletedStep: 8,
        draftGenerationStrategy: 'per_user_sonnet',
        language: 'en',
        createdAt: '2026-01-01T10:00:00Z',
        vibe: 'friendly',
        brandScrapedAt: '2026-01-01T10:05:00Z',
        kbSources: 3,
        kbChunks: 120,
        trackedUsers: 50,
        events: 80,
        drafts: { total: 30, byStatus: { pending: 5, auto_sent: 25 } },
        emailsSent: 25,
        domain: { name: 'acme.io', dkimVerified: true },
        activeEnrollments: 12,
        mailingAddressSet: true,
      },
    ],
    ...overrides,
  };
}

function makeOkSingleResponse(data: unknown) {
  return new Response(JSON.stringify({ data }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeOkListResponse(data: unknown[], total = 1, offset = 0, limit = 25) {
  return new Response(JSON.stringify({ data, meta: { pagination: { total, offset, limit } } }), {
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

describe('admin-users-client', () => {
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

  describe('listAdminUsers()', () => {
    it('fetches GET /admin/users with offset/limit/search query params', async () => {
      fetchMock.mockResolvedValueOnce(makeOkListResponse([makeRow()], 5, 25, 25));
      const result = await listAdminUsers({ offset: 25, limit: 25, search: 'ada' });

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toContain(`${API}/admin/users`);
      expect(url).toContain('offset=25');
      expect(url).toContain('limit=25');
      expect(url).toContain('search=ada');
      expect(init.credentials).toBe('include');
      expect(result.data).toHaveLength(1);
      expect(result.data[0]).toMatchObject({ id: 'user-1', email: 'founder@example.com' });
      expect(result.meta.pagination).toMatchObject({ total: 5, offset: 25, limit: 25 });
    });

    it('omits empty search from the query string', async () => {
      fetchMock.mockResolvedValueOnce(makeOkListResponse([makeRow()]));
      await listAdminUsers({ offset: 0, limit: 25, search: '' });

      const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).not.toContain('search=');
    });

    it('attaches Authorization: Bearer header when a token is stored', async () => {
      localStorageMock.setItem('arm.token', 'jwt-123');
      fetchMock.mockResolvedValueOnce(makeOkListResponse([makeRow()]));
      await listAdminUsers({});

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const headers = init.headers as Record<string, string>;
      expect(headers['Authorization']).toBe('Bearer jwt-123');
    });

    it('throws the first error message on a 403 envelope', async () => {
      fetchMock.mockResolvedValueOnce(
        makeErrorResponse([{ code: 'forbidden', message: 'Admin access required' }], 403),
      );
      await expect(listAdminUsers({})).rejects.toThrow('Admin access required');
    });
  });

  describe('getAdminUser()', () => {
    it('fetches GET /admin/users/:id and returns {data}', async () => {
      fetchMock.mockResolvedValueOnce(makeOkSingleResponse(makeDetail()));
      const result = await getAdminUser('user-1');

      const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${API}/admin/users/user-1`);
      expect(result.data.email).toBe('founder@example.com');
      expect(result.data.projects).toHaveLength(1);
      expect(result.data.projects[0].drafts.byStatus).toMatchObject({ auto_sent: 25 });
    });

    it('throws on a 404 user_not_found envelope', async () => {
      fetchMock.mockResolvedValueOnce(
        makeErrorResponse([{ code: 'user_not_found', message: 'User not found' }], 404),
      );
      await expect(getAdminUser('bad-id')).rejects.toThrow('User not found');
    });

    it('falls back to HTTP status string when the body is unparseable', async () => {
      fetchMock.mockResolvedValueOnce(new Response('nope', { status: 500 }));
      await expect(getAdminUser('user-1')).rejects.toThrow('HTTP 500');
    });
  });
});
