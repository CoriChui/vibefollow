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

const { getSettings, updateSettings, sendTestEmail } = await import('./settings-client');

const API = 'http://localhost:4730/api';

function makeSettings(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    frequencyPreset: 'balanced',
    deadlineHours: 3,
    quietHoursStart: 22,
    quietHoursEnd: 8,
    autoSendEnabled: true,
    fromAddress: 'hello@example.com',
    replyTo: null,
    smtpConfigured: false,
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

describe('settings-client', () => {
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
      localStorageMock.setItem('arm.token', 'test-token');
      fetchMock.mockResolvedValueOnce(makeOkSingleResponse(makeSettings()));
      await getSettings('proj-1');

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const headers = init.headers as Record<string, string>;
      expect(headers['Authorization']).toBe('Bearer test-token');
    });

    it('sends no Authorization header when no token stored', async () => {
      fetchMock.mockResolvedValueOnce(makeOkSingleResponse(makeSettings()));
      await getSettings('proj-1');

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const headers = init.headers as Record<string, string>;
      expect(headers['Authorization']).toBeUndefined();
    });
  });

  describe('getSettings()', () => {
    it('fetches GET /projects/:id/settings and returns unwrapped data', async () => {
      const settings = makeSettings();
      fetchMock.mockResolvedValueOnce(makeOkSingleResponse(settings));
      const result = await getSettings('proj-1');

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${API}/projects/proj-1/settings`);
      expect(init.method).toBe('GET');
      expect(result).toMatchObject({ frequencyPreset: 'balanced', deadlineHours: 3 });
    });

    it('throws error message from error envelope on 4xx', async () => {
      fetchMock.mockResolvedValueOnce(
        makeErrorResponse([{ code: 'NOT_FOUND', message: 'Project not found' }], 404),
      );
      await expect(getSettings('bad-proj')).rejects.toThrow('Project not found');
    });
  });

  describe('updateSettings()', () => {
    it('sends PATCH /projects/:id/settings with body', async () => {
      const updated = makeSettings({ deadlineHours: 5 });
      fetchMock.mockResolvedValueOnce(makeOkSingleResponse(updated));
      const result = await updateSettings('proj-1', { deadlineHours: 5 });

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${API}/projects/proj-1/settings`);
      expect(init.method).toBe('PATCH');
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      expect(body).toMatchObject({ deadlineHours: 5 });
      expect(result).toMatchObject({ deadlineHours: 5 });
    });

    it('throws on 422 with error envelope', async () => {
      fetchMock.mockResolvedValueOnce(
        makeErrorResponse([{ code: 'VALIDATION_ERROR', message: 'Invalid deadline hours' }], 422),
      );
      await expect(updateSettings('proj-1', { deadlineHours: 999 })).rejects.toThrow(
        'Invalid deadline hours',
      );
    });

    it('falls back to HTTP status string when body is not parseable JSON', async () => {
      fetchMock.mockResolvedValueOnce(
        new Response('server error', { status: 503, headers: { 'Content-Type': 'text/plain' } }),
      );
      await expect(updateSettings('proj-1', {})).rejects.toThrow('HTTP 503');
    });
  });

  describe('sendTestEmail()', () => {
    it('sends POST /projects/:id/settings/test-email', async () => {
      fetchMock.mockResolvedValueOnce(new Response(null, { status: 200 }));
      await sendTestEmail('proj-1');

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${API}/projects/proj-1/settings/test-email`);
      expect(init.method).toBe('POST');
    });

    it('throws on failure', async () => {
      fetchMock.mockResolvedValueOnce(
        makeErrorResponse([{ code: 'SMTP_ERROR', message: 'SMTP not configured' }], 400),
      );
      await expect(sendTestEmail('proj-1')).rejects.toThrow('SMTP not configured');
    });
  });
});
