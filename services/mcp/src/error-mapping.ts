/**
 * Maps LoopbackHttpError instances to MCP wire-format error responses.
 *
 * 4xx errors → CallToolResult with isError: true (client-visible tool errors)
 * 5xx errors → JSON-RPC -32000 server error with optional retryAfter in data
 */

import { LoopbackHttpError } from './loopback/loopback-http.client.js';

/** MCP CallToolResult shape for error responses. Compatible with the SDK's CallToolResult. */
export interface CallToolErrorResult {
  isError: true;
  content: Array<{ type: 'text'; text: string }>;
  /** Index signature required for compatibility with the MCP SDK's CallToolResult. */
  [key: string]: unknown;
}

/** JSON-RPC error object shape (MCP server errors). */
export interface JsonRpcServerError {
  code: -32000;
  message: string;
  data?: {
    statusCode: number;
    body: string;
    retryAfter?: string;
  };
}

/** Union of the two possible error shapes. */
export type McpErrorResponse =
  | { kind: 'tool_error'; result: CallToolErrorResult }
  | { kind: 'rpc_error'; error: JsonRpcServerError };

/**
 * Map a LoopbackHttpError to an MCP error response.
 *
 * - 429 → rpc_error (JSON-RPC -32000 with retryAfter in data)
 * - other 4xx → tool_error (CallToolResult with isError: true)
 * - 5xx → rpc_error (JSON-RPC -32000 with retryAfter in data if present)
 */
export function mapHttpErrorToMcp(err: LoopbackHttpError): McpErrorResponse {
  if (err.statusCode === 429) {
    return {
      kind: 'rpc_error',
      error: {
        code: -32000,
        message: `MCP rate limit exceeded (HTTP 429)`,
        data: {
          statusCode: 429,
          body: err.body.slice(0, 500),
          ...(err.retryAfter !== undefined ? { retryAfter: err.retryAfter } : {}),
        },
      },
    };
  }

  if (err.statusCode >= 400 && err.statusCode < 500) {
    let message: string;
    try {
      const parsed = JSON.parse(err.body) as { errors?: Array<{ message?: string }> };
      message = parsed.errors?.[0]?.message ?? err.message;
    } catch {
      message = err.message;
    }

    return {
      kind: 'tool_error',
      result: {
        isError: true,
        content: [
          {
            type: 'text',
            text: `Tool error (HTTP ${err.statusCode}): ${message}`,
          },
        ],
      },
    };
  }

  // 5xx — server error
  return {
    kind: 'rpc_error',
    error: {
      code: -32000,
      message: `Upstream server error (HTTP ${err.statusCode})`,
      data: {
        statusCode: err.statusCode,
        body: err.body.slice(0, 500),
        ...(err.retryAfter !== undefined ? { retryAfter: err.retryAfter } : {}),
      },
    },
  };
}
