import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock env before importing the module under test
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

const { register, get } = await import('./email-domain-client');

const API = 'http://localhost:4730/api';

const RAW_DOMAIN = {
  id: 'domain-uuid-1',
  name: 'acme.io',
  dkimHost: 'pm._domainkey.acme.io',
  dkimTextValue: 'k=rsa; p=AAAA...',
  returnPathCnameValue: 'pm.mtasv.net',
  dkimVerified: false,
  transientSendActive: true,
  status: 'pending_dns' as const,
  postmarkDomainId: '12345',
  postmarkSignatureId: '999',
  signaturePendingDelete: false,
  createdAt: '2026-04-29T00:00:00Z',
  updatedAt: '2026-04-29T00:00:00Z',
  dkimVerifiedAt: null,
  projectId: 'proj-1',
};

const RAW_DNS_RECORDS = {
  dkimHost: 'pm._domainkey.acme.io',
  dkimTextValue: 'k=rsa; p=AAAA...',
  returnPathCnameValue: 'pm.mtasv.net',
  recommendedDmarcTxt: 'v=DMARC1; p=quarantine; rua=mailto:dmarc@aifollowups.com',
};

function makeOkResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify({ data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeErrorResponse(errors: Array<{ code: string; message: string }>, status = 400) {
  return new Response(JSON.stringify({ errors }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('email-domain-client', () => {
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
    it('attaches Bearer token when stored', async () => {
      localStorageMock.setItem('arm.token', 'my-token');
      fetchMock.mockResolvedValueOnce(
        makeOkResponse({ domain: RAW_DOMAIN, dnsRecords: RAW_DNS_RECORDS }),
      );

      await get('proj-1');

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const headers = init.headers as Record<string, string>;
      expect(headers['Authorization']).toBe('Bearer my-token');
    });

    it('sends no Authorization header when no token stored', async () => {
      fetchMock.mockResolvedValueOnce(
        makeOkResponse({ domain: RAW_DOMAIN, dnsRecords: RAW_DNS_RECORDS }),
      );

      await get('proj-1');

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const headers = init.headers as Record<string, string>;
      expect(headers['Authorization']).toBeUndefined();
    });
  });

  describe('register()', () => {
    it('POSTs to /projects/:id/email-domain and returns normalised EmailDomain', async () => {
      fetchMock.mockResolvedValueOnce(
        makeOkResponse({ domain: RAW_DOMAIN, dnsRecords: RAW_DNS_RECORDS }, 201),
      );

      const result = await register('proj-1', { domain: 'acme.io' });

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${API}/projects/proj-1/email-domain`);
      expect(init.method).toBe('POST');
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      expect(body).toMatchObject({ domain: 'acme.io' });

      expect(result.id).toBe('domain-uuid-1');
      expect(result.name).toBe('acme.io');
      expect(result.dkimHost).toBe('pm._domainkey.acme.io');
      expect(result.dkimTextValue).toBe('k=rsa; p=AAAA...');
      expect(result.returnPathHost).toBe('pm-bounces.acme.io');
      expect(result.returnPathCNAMEValue).toBe('pm.mtasv.net');
      expect(result.dkimVerified).toBe(false);
      expect(result.transientSendActive).toBe(true);
      expect(result.status).toBe('pending_dns');
      expect(result.recommendedDmarcTxt).toBe(
        'v=DMARC1; p=quarantine; rua=mailto:dmarc@aifollowups.com',
      );
    });

    it('throws error message from error envelope on 400', async () => {
      fetchMock.mockResolvedValueOnce(
        makeErrorResponse([
          { code: 'domain_already_registered', message: 'Domain already registered' },
        ]),
      );

      await expect(register('proj-1', { domain: 'acme.io' })).rejects.toThrow(
        'Domain already registered',
      );
    });

    it('throws HTTP status string when body is not parseable JSON', async () => {
      fetchMock.mockResolvedValueOnce(
        new Response('server error', { status: 503, headers: { 'Content-Type': 'text/plain' } }),
      );

      await expect(register('proj-1', { domain: 'acme.io' })).rejects.toThrow('HTTP 503');
    });

    it('throws on 5xx with error envelope', async () => {
      fetchMock.mockResolvedValueOnce(
        makeErrorResponse([{ code: 'INTERNAL_ERROR', message: 'Postmark unavailable' }], 500),
      );

      await expect(register('proj-1', { domain: 'acme.io' })).rejects.toThrow(
        'Postmark unavailable',
      );
    });
  });

  describe('get()', () => {
    it('GETs /projects/:id/email-domain and returns normalised EmailDomain', async () => {
      fetchMock.mockResolvedValueOnce(
        makeOkResponse({ domain: RAW_DOMAIN, dnsRecords: RAW_DNS_RECORDS }),
      );

      const result = await get('proj-1');

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${API}/projects/proj-1/email-domain`);
      expect(init.method).toBe('GET');

      expect(result).not.toBeNull();
      expect(result!.name).toBe('acme.io');
    });

    it('returns null on 404 (domain not yet registered)', async () => {
      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify({ errors: [{ code: 'domain_not_registered', message: 'Not found' }] }),
          {
            status: 404,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      );

      const result = await get('proj-1');

      expect(result).toBeNull();
    });

    it('throws on non-404 errors', async () => {
      fetchMock.mockResolvedValueOnce(
        makeErrorResponse([{ code: 'NOT_FOUND', message: 'Project not found' }], 403),
      );

      await expect(get('proj-1')).rejects.toThrow('Project not found');
    });

    it('throws on 5xx', async () => {
      fetchMock.mockResolvedValueOnce(
        new Response('server error', { status: 500, headers: { 'Content-Type': 'text/plain' } }),
      );

      await expect(get('proj-1')).rejects.toThrow('HTTP 500');
    });
  });
});
