/**
 * error-mapping.spec.ts
 *
 * Tests:
 * 1. 4xx LoopbackHttpError → CallToolResult with isError: true
 * 2. 5xx LoopbackHttpError → JSON-RPC -32000 error
 * 3. 5xx with Retry-After header → retryAfter populated in data
 * 4. 5xx without Retry-After → data.retryAfter is undefined
 * 5. 4xx with structured API error body → message extracted from errors[0].message
 * 6. 429 with Retry-After → rpc_error -32000 with data.retryAfter
 * 7. 429 without Retry-After → rpc_error -32000 with data.retryAfter undefined
 */

import { LoopbackHttpError } from './loopback/loopback-http.client.js';
import { mapHttpErrorToMcp } from './error-mapping.js';

function makeHttpError(statusCode: number, body: string, retryAfter?: string): LoopbackHttpError {
  return new LoopbackHttpError(statusCode, body, retryAfter);
}

describe('mapHttpErrorToMcp', () => {
  describe('429 rate limit → rpc_error', () => {
    it('429 with Retry-After → rpc_error -32000 with data.retryAfter', () => {
      const err = makeHttpError(
        429,
        JSON.stringify({ errors: [{ code: 'rate_limit_exceeded', message: 'rate limited' }] }),
        '45',
      );
      const result = mapHttpErrorToMcp(err);
      expect(result.kind).toBe('rpc_error');
      if (result.kind === 'rpc_error') {
        expect(result.error.code).toBe(-32000);
        expect(result.error.data?.statusCode).toBe(429);
        expect(result.error.data?.retryAfter).toBe('45');
      }
    });

    it('429 without Retry-After → rpc_error with data.retryAfter undefined', () => {
      const err = makeHttpError(429, 'rate limited');
      const result = mapHttpErrorToMcp(err);
      expect(result.kind).toBe('rpc_error');
      if (result.kind === 'rpc_error') {
        expect(result.error.code).toBe(-32000);
        expect(result.error.data?.retryAfter).toBeUndefined();
      }
    });

    it('429 → NOT a tool_error', () => {
      const err = makeHttpError(429, 'rate limited', '30');
      const result = mapHttpErrorToMcp(err);
      expect(result.kind).not.toBe('tool_error');
    });
  });

  describe('4xx errors → tool_error', () => {
    it('400 → kind tool_error with isError: true', () => {
      const err = makeHttpError(400, 'Bad Request');
      const result = mapHttpErrorToMcp(err);
      expect(result.kind).toBe('tool_error');
      if (result.kind === 'tool_error') {
        expect(result.result.isError).toBe(true);
        expect(result.result.content).toHaveLength(1);
        expect(result.result.content[0].type).toBe('text');
      }
    });

    it('403 → text mentions HTTP 403', () => {
      const err = makeHttpError(403, 'Forbidden');
      const result = mapHttpErrorToMcp(err);
      expect(result.kind).toBe('tool_error');
      if (result.kind === 'tool_error') {
        expect(result.result.content[0].text).toContain('403');
      }
    });

    it('404 with structured body → extracts errors[0].message', () => {
      const body = JSON.stringify({ errors: [{ code: 'not_found', message: 'User not found' }] });
      const err = makeHttpError(404, body);
      const result = mapHttpErrorToMcp(err);
      expect(result.kind).toBe('tool_error');
      if (result.kind === 'tool_error') {
        expect(result.result.content[0].text).toContain('User not found');
      }
    });

    it('422 with non-JSON body → falls back to raw message', () => {
      const err = makeHttpError(422, 'plain text error');
      const result = mapHttpErrorToMcp(err);
      expect(result.kind).toBe('tool_error');
      if (result.kind === 'tool_error') {
        expect(result.result.content[0].text).toContain('422');
      }
    });

    it('499 → still tool_error (boundary check)', () => {
      const err = makeHttpError(499, 'client closed request');
      const result = mapHttpErrorToMcp(err);
      expect(result.kind).toBe('tool_error');
    });
  });

  describe('5xx errors → rpc_error', () => {
    it('500 → kind rpc_error with code -32000', () => {
      const err = makeHttpError(500, 'Internal Server Error');
      const result = mapHttpErrorToMcp(err);
      expect(result.kind).toBe('rpc_error');
      if (result.kind === 'rpc_error') {
        expect(result.error.code).toBe(-32000);
      }
    });

    it('503 with Retry-After → retryAfter populated in data', () => {
      const err = makeHttpError(503, 'Service Unavailable', '60');
      const result = mapHttpErrorToMcp(err);
      expect(result.kind).toBe('rpc_error');
      if (result.kind === 'rpc_error') {
        expect(result.error.data?.retryAfter).toBe('60');
      }
    });

    it('502 without Retry-After → retryAfter is undefined in data', () => {
      const err = makeHttpError(502, 'Bad Gateway');
      const result = mapHttpErrorToMcp(err);
      expect(result.kind).toBe('rpc_error');
      if (result.kind === 'rpc_error') {
        expect(result.error.data?.retryAfter).toBeUndefined();
      }
    });

    it('5xx data.statusCode matches the error statusCode', () => {
      const err = makeHttpError(504, 'Gateway Timeout');
      const result = mapHttpErrorToMcp(err);
      if (result.kind === 'rpc_error') {
        expect(result.error.data?.statusCode).toBe(504);
      }
    });

    it('message mentions the status code', () => {
      const err = makeHttpError(500, 'Internal Server Error');
      const result = mapHttpErrorToMcp(err);
      if (result.kind === 'rpc_error') {
        expect(result.error.message).toContain('500');
      }
    });
  });
});
