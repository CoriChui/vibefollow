import type { z } from 'zod';

/**
 * Per-call execution context passed to every tool handler.
 * Diverges by `executorKind`:
 *   - 'mcp' — apiClient is provided; the handler should call back into the API
 *     via HTTP (or whatever transport the MCP server uses). services is undefined.
 *   - 'in-process' — services is provided; the handler is running inside the API
 *     and may call services directly. apiClient is undefined.
 */
export interface ToolHandlerCtx {
  /** Project the tool call is scoped to. */
  projectId: string;
  /** Founder authenticated for this call. */
  founderId: string;
  /** Which executor is running this tool. */
  executorKind: 'mcp' | 'in-process';
  /** API client for MCP-mode handlers. */
  apiClient?: unknown;
  /** Service container for in-process handlers. */
  services?: unknown;
  /** Idempotency key for write tools (per the cross-cutting research gap). */
  idempotencyKey?: string;
}

/**
 * The shape of a tool definition. The registry stores these unchanged.
 * Use `defineTool()` rather than constructing manually for correct type inference.
 */
export interface ToolDefinitionSpec<I = unknown, O = unknown> {
  /** Snake_case `af_` prefixed name (e.g. `af_list_users`). */
  name: string;
  /** One-line description shown to the LLM. */
  description: string;
  /** Zod schema validating `args` before the handler runs. */
  inputSchema: z.ZodType<I>;
  /** True if this tool mutates state (requires confirmation in MCP mode). */
  destructive: boolean;
  /** True if the executor must obtain a confirmation token before invoking. */
  confirmationRequired: boolean;
  /** OAuth-style scope tags ('read:users', 'write:drafts', etc.). */
  scopes: readonly string[];
  /** True if this tool requires an idempotency key on every invocation. */
  idempotencyRequired?: boolean;
  /** The actual handler. */
  handler: (args: I, ctx: ToolHandlerCtx) => Promise<O>;
}

/** Alias — the registry stores Specs unchanged. */
export type ToolDefinition<I = unknown, O = unknown> = ToolDefinitionSpec<I, O>;

/** Re-export for ergonomic any-shape usage. */
export type { ZodTypeAny } from 'zod';
