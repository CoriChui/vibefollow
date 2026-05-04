/**
 * loopback-http.client.spec.ts
 *
 * Tests:
 * 1. Authorization header is set correctly on every request
 * 2. 4xx responses throw LoopbackHttpError with correct statusCode and body
 * 3. 5xx responses with Retry-After header populate retryAfter on the error
 * 4. Successful responses are parsed as JSON and returned
 * 5. readResource unwraps the { data: ... } wrapper from the API
 *
 * Strategy: Instead of mocking the undici module (difficult in ESM mode), we
 * create a real LoopbackHttpClient and then inject a stub "pool" that captures
 * requests and returns pre-configured responses. The stub implements the same
 * minimal interface (request(), close()) that LoopbackHttpClient relies on.
 */

import { LoopbackHttpClient, LoopbackHttpError } from './loopback-http.client.js';

// ── Stub pool types ──────────────────────────────────────────────────────────

interface StubRequest {
  path: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

interface StubResponse {
  statusCode: number;
  headers: Record<string, string | string[]>;
  body: { text: () => Promise<string> };
}

interface StubPool {
  capturedRequests: StubRequest[];
  request(args: StubRequest): Promise<StubResponse>;
  close(): Promise<void>;
}

function makeStubPool(responses: StubResponse[]): StubPool {
  const capturedRequests: StubRequest[] = [];
  return {
    capturedRequests,
    request(args: StubRequest): Promise<StubResponse> {
      capturedRequests.push(args);
      const response = responses.shift();
      if (!response) {
        return Promise.reject(new Error('No stub response configured'));
      }
      return Promise.resolve(response);
    },
    close(): Promise<void> {
      return Promise.resolve();
    },
  };
}

function stubOk(body: unknown, headers: Record<string, string> = {}): StubResponse {
  return {
    statusCode: 200,
    headers,
    body: { text: () => Promise.resolve(JSON.stringify(body)) },
  };
}

function stubError(
  statusCode: number,
  body: string,
  headers: Record<string, string> = {},
): StubResponse {
  return {
    statusCode,
    headers,
    body: { text: () => Promise.resolve(body) },
  };
}

// ── Factory: creates a LoopbackHttpClient with a stub pool injected ──────────

function makeClient(responses: StubResponse[]): {
  client: LoopbackHttpClient;
  pool: StubPool;
} {
  const pool = makeStubPool(responses);
  const client = new LoopbackHttpClient({
    apiKey: 'AF_MCP_testkey',
    baseUrl: 'https://example.com/api',
  });
  // Inject the stub pool directly — LoopbackHttpClient stores pool as a private field
  (client as unknown as { pool: StubPool }).pool = pool;
  return { client, pool };
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe('LoopbackHttpClient', () => {
  describe('invokeTool', () => {
    it('sends POST to /api/internal/mcp/tools/:name with Authorization header', async () => {
      const { client, pool } = makeClient([stubOk({ data: { result: 42 } })]);
      await client.invokeTool('af_list_users', { limit: 10 });
      const req = pool.capturedRequests[0];
      expect(req.method).toBe('POST');
      expect(req.path).toBe('/api/internal/mcp/tools/af_list_users');
      expect(req.headers['authorization']).toBe('Bearer AF_MCP_testkey');
    });

    it('sends the args as JSON body', async () => {
      const { client, pool } = makeClient([stubOk({ data: {} })]);
      await client.invokeTool('af_search_kb', { query: 'pricing' });
      const req = pool.capturedRequests[0];
      const parsed = JSON.parse(req.body) as { args: { query: string } };
      expect(parsed.args).toEqual({ query: 'pricing' });
    });

    it('returns the parsed response body on success', async () => {
      const { client } = makeClient([stubOk({ data: { rowCount: 5 } })]);
      const result = await client.invokeTool('af_list_users', {});
      expect(result).toEqual({ data: { rowCount: 5 } });
    });

    it('throws LoopbackHttpError on 4xx response', async () => {
      const { client } = makeClient([stubError(403, '{"errors":[{"code":"forbidden"}]}')]);
      await expect(client.invokeTool('af_list_users', {})).rejects.toBeInstanceOf(
        LoopbackHttpError,
      );
    });

    it('LoopbackHttpError has correct statusCode on 404', async () => {
      const { client } = makeClient([stubError(404, 'not found')]);
      try {
        await client.invokeTool('af_list_users', {});
        throw new Error('expected throw');
      } catch (e) {
        expect(e).toBeInstanceOf(LoopbackHttpError);
        expect((e as LoopbackHttpError).statusCode).toBe(404);
      }
    });

    it('LoopbackHttpError.body contains the raw response text', async () => {
      const { client } = makeClient([stubError(422, 'Unprocessable Entity')]);
      try {
        await client.invokeTool('af_list_users', {});
        throw new Error('expected throw');
      } catch (e) {
        expect((e as LoopbackHttpError).body).toBe('Unprocessable Entity');
      }
    });

    it('LoopbackHttpError.retryAfter is populated from Retry-After header on 5xx', async () => {
      const { client } = makeClient([
        stubError(503, 'Service Unavailable', { 'retry-after': '30' }),
      ]);
      try {
        await client.invokeTool('af_list_users', {});
        throw new Error('expected throw');
      } catch (e) {
        expect(e).toBeInstanceOf(LoopbackHttpError);
        expect((e as LoopbackHttpError).retryAfter).toBe('30');
      }
    });

    it('LoopbackHttpError.retryAfter is undefined when Retry-After header is absent', async () => {
      const { client } = makeClient([stubError(500, 'Internal Server Error')]);
      try {
        await client.invokeTool('af_list_users', {});
        throw new Error('expected throw');
      } catch (e) {
        expect((e as LoopbackHttpError).retryAfter).toBeUndefined();
      }
    });
  });

  describe('readResource', () => {
    it('sends POST to /api/internal/mcp/resources/read with the uri in body', async () => {
      const { client, pool } = makeClient([
        stubOk({
          data: { uri: 'af://projects', mimeType: 'application/json', text: '{}' },
        }),
      ]);
      await client.readResource('af://projects');
      const req = pool.capturedRequests[0];
      expect(req.path).toBe('/api/internal/mcp/resources/read');
      const parsed = JSON.parse(req.body) as { uri: string };
      expect(parsed.uri).toBe('af://projects');
    });

    it('unwraps the { data: ... } wrapper and returns ResourceContents', async () => {
      const { client } = makeClient([
        stubOk({
          data: { uri: 'af://projects', mimeType: 'application/json', text: '{"projects":[]}' },
        }),
      ]);
      const result = await client.readResource('af://projects');
      expect(result).toEqual({
        uri: 'af://projects',
        mimeType: 'application/json',
        text: '{"projects":[]}',
      });
    });
  });
});
