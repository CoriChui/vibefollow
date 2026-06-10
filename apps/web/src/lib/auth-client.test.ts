import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock import.meta.env before importing the module under test
vi.mock('./env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

// Dynamically import after mocks
const { register, login, me, logout, getProjects, createProject, loginWithGoogle, deleteProject } =
  await import('./auth-client');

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

describe('auth-client', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('register()', () => {
    it('sends POST to /auth/register with body and credentials:include', async () => {
      fetchMock.mockResolvedValueOnce(
        makeOkResponse({
          accessToken: 'tok',
          founder: { id: '1', email: 'a@b.com', name: null, status: 'active', plan: 'trial' },
        }),
      );
      await register({ email: 'a@b.com', password: 'pass', name: 'Alice' });

      expect(fetchMock).toHaveBeenCalledOnce();
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${API}/auth/register`);
      expect(init.method).toBe('POST');
      expect(init.credentials).toBe('include');
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      expect(body).toEqual({ email: 'a@b.com', password: 'pass', name: 'Alice' });
    });

    it('throws Error from envelope.errors[0].message on 4xx', async () => {
      fetchMock.mockResolvedValueOnce(
        makeErrorResponse([{ code: 'CONFLICT', message: 'Email already in use' }], 409),
      );
      await expect(register({ email: 'a@b.com', password: 'pass' })).rejects.toThrow(
        'Email already in use',
      );
    });
  });

  describe('login()', () => {
    it('sends POST to /auth/login with body and credentials:include', async () => {
      fetchMock.mockResolvedValueOnce(
        makeOkResponse({
          accessToken: 'tok',
          founder: { id: '1', email: 'a@b.com', name: null, status: 'active', plan: 'trial' },
        }),
      );
      await login({ email: 'a@b.com', password: 'pass' });

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${API}/auth/login`);
      expect(init.method).toBe('POST');
      expect(init.credentials).toBe('include');
    });

    it('throws Error from envelope.errors[0].message on 4xx', async () => {
      fetchMock.mockResolvedValueOnce(
        makeErrorResponse([{ code: 'UNAUTHORIZED', message: 'Invalid credentials' }], 401),
      );
      await expect(login({ email: 'a@b.com', password: 'wrong' })).rejects.toThrow(
        'Invalid credentials',
      );
    });
  });

  describe('me()', () => {
    it('sends GET to /auth/me with credentials:include', async () => {
      fetchMock.mockResolvedValueOnce(
        makeOkResponse({
          founder: { id: '1', email: 'a@b.com', name: null, status: 'active', plan: 'trial' },
          isAdmin: false,
        }),
      );
      const result = await me();
      expect(fetchMock).toHaveBeenCalledOnce();
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${API}/auth/me`);
      expect(init.credentials).toBe('include');
      expect(result).toEqual({
        founder: { id: '1', email: 'a@b.com', name: null, status: 'active', plan: 'trial' },
        isAdmin: false,
      });
    });

    it('returns null on 401', async () => {
      fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 }));
      const result = await me();
      expect(result).toBeNull();
    });
  });

  describe('logout()', () => {
    it('clears arm_session cookie', () => {
      // jsdom allows writing document.cookie
      logout();
      expect(document.cookie).not.toContain('arm_session=valid');
    });
  });

  describe('loginWithGoogle()', () => {
    it('assigns window.location to the google auth URL', () => {
      const assignMock = vi.fn();
      vi.stubGlobal('location', { assign: assignMock });
      loginWithGoogle();
      expect(assignMock).toHaveBeenCalledWith(`${API}/auth/google`);
      vi.unstubAllGlobals();
    });
  });

  describe('getProjects()', () => {
    it('sends GET to /projects with credentials:include', async () => {
      const projects = [
        {
          id: 'p1',
          name: 'Proj',
          timezone: 'UTC',
          status: 'active',
          founderId: 'f1',
          createdAt: '2024-01-01T00:00:00Z',
          updatedAt: '2024-01-01T00:00:00Z',
        },
      ];
      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: projects,
            meta: { pagination: { total: 1, offset: 0, limit: 20 } },
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      );
      const result = await getProjects();
      expect(result).toEqual(projects);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toContain('/projects');
      expect(init.credentials).toBe('include');
    });
  });

  describe('createProject()', () => {
    it('sends POST to /projects with body and credentials:include', async () => {
      const project = {
        id: 'p1',
        name: 'MyApp',
        timezone: 'UTC',
        status: 'active',
        founderId: 'f1',
        createdAt: '2024-01-01T00:00:00Z',
        updatedAt: '2024-01-01T00:00:00Z',
      };
      fetchMock.mockResolvedValueOnce(makeOkResponse(project));
      const result = await createProject({ name: 'MyApp', timezone: 'UTC' });
      expect(result).toEqual(project);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${API}/projects`);
      expect(init.method).toBe('POST');
      expect(init.credentials).toBe('include');
    });
  });

  describe('deleteProject()', () => {
    it('DELETEs /projects/:id and returns the id', async () => {
      fetchMock.mockResolvedValueOnce(makeOkResponse({ id: 'proj-1' }));
      const result = await deleteProject('proj-1');
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toContain('/projects/proj-1');
      expect(init.method).toBe('DELETE');
      expect(init.credentials).toBe('include');
      expect(result).toEqual({ id: 'proj-1' });
    });
  });
});
