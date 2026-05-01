import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock env before importing the module under test
vi.mock('./env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

// localStorage shim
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

const { autoImportProductFacts, saveProductFacts, addKbSource, createKeyAction, createApiKey } =
  await import('./onboarding-client');

const API = 'http://localhost:4730/api';

function makeOkResponse(data: unknown) {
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

describe('onboarding-client', () => {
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
      fetchMock.mockResolvedValueOnce(
        makeOkResponse({
          product_name: 'MyApp',
          value_prop: 'v',
          tariffs: 't',
          features: 'f',
        }),
      );

      await autoImportProductFacts('proj-1', 'https://example.com');

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const headers = init.headers as Record<string, string>;
      expect(headers['Authorization']).toBe('Bearer test-token');
    });

    it('omits Authorization header when no token is stored', async () => {
      fetchMock.mockResolvedValueOnce(
        makeOkResponse({
          product_name: 'MyApp',
          value_prop: 'v',
          tariffs: 't',
          features: 'f',
        }),
      );

      await autoImportProductFacts('proj-1', 'https://example.com');

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const headers = init.headers as Record<string, string>;
      expect(headers['Authorization']).toBeUndefined();
    });
  });

  describe('autoImportProductFacts()', () => {
    it('POSTs to /projects/:id/onboarding/auto-import and unwraps data', async () => {
      const facts = { product_name: 'MyApp', value_prop: 'v', tariffs: 't', features: 'f' };
      fetchMock.mockResolvedValueOnce(makeOkResponse(facts));

      const result = await autoImportProductFacts('proj-1', 'https://example.com');

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${API}/projects/proj-1/onboarding/auto-import`);
      expect(init.method).toBe('POST');
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      expect(body).toEqual({ homepageUrl: 'https://example.com' });
      expect(result).toMatchObject(facts);
    });

    it('throws error from error envelope on failure', async () => {
      fetchMock.mockResolvedValueOnce(
        makeErrorResponse([{ code: 'IMPORT_FAILED', message: 'Could not fetch URL' }], 422),
      );
      await expect(autoImportProductFacts('proj-1', 'https://bad.com')).rejects.toThrow(
        'Could not fetch URL',
      );
    });

    it('falls back to HTTP status string when body is not parseable', async () => {
      fetchMock.mockResolvedValueOnce(
        new Response('error', { status: 503, headers: { 'Content-Type': 'text/plain' } }),
      );
      await expect(autoImportProductFacts('proj-1', 'https://bad.com')).rejects.toThrow('HTTP 503');
    });
  });

  describe('saveProductFacts()', () => {
    it('PATCHes /projects/:id/onboarding/product-facts and unwraps data', async () => {
      const facts = {
        product_name: 'MyApp',
        value_prop: 'v',
        tariffs: [{ name: 'Starter', summary: 'Core' }],
        features: [{ name: 'Feature A', summary: 'Does A' }],
      };
      fetchMock.mockResolvedValueOnce(makeOkResponse(facts));

      const result = await saveProductFacts('proj-1', facts);

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${API}/projects/proj-1/onboarding/product-facts`);
      expect(init.method).toBe('PATCH');
      expect(result).toMatchObject(facts);
    });
  });

  describe('addKbSource()', () => {
    it('POSTs to /projects/:id/knowledge/sources/url', async () => {
      const source = {
        id: 'src-1',
        projectId: 'proj-1',
        url: 'https://docs.com',
        status: 'pending',
        createdAt: '2026-01-01T00:00:00Z',
      };
      fetchMock.mockResolvedValueOnce(makeOkResponse(source));

      const result = await addKbSource('proj-1', 'https://docs.com');

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${API}/projects/proj-1/knowledge/sources/url`);
      expect(init.method).toBe('POST');
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      expect(body).toEqual({ url: 'https://docs.com' });
      expect(result.id).toBe('src-1');
    });
  });

  describe('createKeyAction()', () => {
    it('POSTs to /projects/:id/key-actions and unwraps data', async () => {
      const keyAction = {
        id: 'ka-1',
        projectId: 'proj-1',
        name: 'Signed Up',
        eventNames: ['signed_up'],
        weight: 5,
        requiredCount: 1,
        isConversion: false,
        position: 0,
        createdAt: '2026-01-01T00:00:00Z',
      };
      fetchMock.mockResolvedValueOnce(makeOkResponse(keyAction));

      const result = await createKeyAction('proj-1', {
        name: 'Signed Up',
        eventNames: ['signed_up'],
        weight: 5,
      });

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${API}/projects/proj-1/key-actions`);
      expect(init.method).toBe('POST');
      expect(result.name).toBe('Signed Up');
      expect(result.eventNames).toEqual(['signed_up']);
    });

    it('throws error from error envelope', async () => {
      fetchMock.mockResolvedValueOnce(
        makeErrorResponse([{ code: 'VALIDATION', message: 'Event name is required' }], 422),
      );
      await expect(createKeyAction('proj-1', { name: '', eventNames: [] })).rejects.toThrow(
        'Event name is required',
      );
    });
  });

  describe('createApiKey()', () => {
    it('POSTs to /projects/:id/api-keys and unwraps data', async () => {
      const apiKey = {
        id: 'key-1',
        projectId: 'proj-1',
        name: 'Default',
        prefix: 'arm_',
        plaintext: 'arm_supersecrettoken',
        last4: 'oken',
        status: 'active',
        createdAt: '2026-01-01T00:00:00Z',
      };
      fetchMock.mockResolvedValueOnce(makeOkResponse(apiKey));

      const result = await createApiKey('proj-1', 'Default');

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${API}/projects/proj-1/api-keys`);
      expect(init.method).toBe('POST');
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      expect(body).toEqual({ name: 'Default' });
      expect(result.plaintext).toBe('arm_supersecrettoken');
    });
  });
});
