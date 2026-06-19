import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Mock import.meta.env before importing the module under test
vi.mock('./env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

// Mock localStorage (mirrors drafts-client.test.ts — jsdom doesn't expose it
// without --localstorage-file)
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

const { approveDraftCluster, skipDraftCluster, postponeDraftCluster, sendNowDraftCluster } =
  await import('./cluster-actions-client');

const PROJECT = 'proj-1';
const SELECTOR = { triggerRule: 'onboarding_stall', status: 'pending' };

function mockOk(data: unknown) {
  return vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ data }),
  } as unknown as Response);
}

describe('cluster-actions-client', () => {
  beforeEach(() => {
    localStorageMock.setItem('arm.token', 't0ken');
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('localStorage', localStorageMock);
    localStorageMock.clear();
  });

  it('approveDraftCluster POSTs the selector and returns affected', async () => {
    const fetchMock = mockOk({ triggerRule: 'onboarding_stall', status: 'pending', affected: 174 });
    vi.stubGlobal('fetch', fetchMock);

    const res = await approveDraftCluster(PROJECT, SELECTOR);

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('/projects/proj-1/drafts/bulk/approve');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual(SELECTOR);
    expect(res.affected).toBe(174);
  });

  it('skipDraftCluster POSTs to the skip route', async () => {
    const fetchMock = mockOk({ triggerRule: 'onboarding_stall', status: 'pending', affected: 5 });
    vi.stubGlobal('fetch', fetchMock);
    await skipDraftCluster(PROJECT, SELECTOR);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/drafts/bulk/skip');
  });

  it('postponeDraftCluster includes hours in the body', async () => {
    const fetchMock = mockOk({ triggerRule: 'onboarding_stall', status: 'pending', affected: 5 });
    vi.stubGlobal('fetch', fetchMock);
    await postponeDraftCluster(PROJECT, SELECTOR, 4);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({
      ...SELECTOR,
      hours: 4,
    });
  });

  it('sendNowDraftCluster POSTs to the send-now route with the selector', async () => {
    const fetchMock = mockOk({ triggerRule: 'onboarding_stall', status: 'pending', affected: 12 });
    vi.stubGlobal('fetch', fetchMock);

    const res = await sendNowDraftCluster(PROJECT, SELECTOR);

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('/projects/proj-1/drafts/bulk/send-now');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual(SELECTOR);
    expect(res.affected).toBe(12);
  });

  it('throws the API error message on a non-ok response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 422,
        json: async () => ({ errors: [{ code: 'invalid_transition', message: 'nope' }] }),
      } as unknown as Response),
    );
    await expect(approveDraftCluster(PROJECT, SELECTOR)).rejects.toThrow('nope');
  });
});
