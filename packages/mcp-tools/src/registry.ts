import type { ToolDefinition, ToolHandlerCtx } from './types.js';
import {
  DuplicateToolError,
  InvalidToolNameError,
  InvalidToolSchemaError,
  UnknownToolError,
} from './errors.js';

/** Symbol gate for the test-only unregister path. */
export const __TEST_ONLY__ = Symbol('mcp-tools:__TEST_ONLY__');

const VALID_TOOL_NAME = /^af_[a-z0-9_]+$/;

/**
 * In-memory registry consumed by both executors (in-app chatbot + MCP server).
 * Tool definitions live here once; transport/auth/confirmation diverge per executor.
 */
export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition>();

  /**
   * Register a tool definition. Throws on:
   *   - duplicate name (DuplicateToolError)
   *   - name not matching /^af_[a-z0-9_]+$/ (InvalidToolNameError)
   *   - missing or non-Zod inputSchema (InvalidToolSchemaError)
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  register(tool: ToolDefinition<any, any>): void {
    if (!VALID_TOOL_NAME.test(tool.name)) {
      throw new InvalidToolNameError(tool.name);
    }
    if (this.tools.has(tool.name)) {
      throw new DuplicateToolError(tool.name);
    }
    if (!isZodSchema(tool.inputSchema)) {
      throw new InvalidToolSchemaError(tool.name);
    }
    this.tools.set(tool.name, tool);
  }

  get(name: string): ToolDefinition | undefined {
    return this.tools.get(name);
  }

  /** Returns a frozen snapshot of the registered tools. */
  list(): readonly ToolDefinition[] {
    return Object.freeze([...this.tools.values()]);
  }

  /**
   * Look up a tool by name, validate args via its Zod schema, then invoke its handler.
   * Throws UnknownToolError if name is unknown; ZodError propagates from inputSchema.parse.
   */
  async execute<I, O>(name: string, args: unknown, ctx: ToolHandlerCtx): Promise<O> {
    const tool = this.tools.get(name) as ToolDefinition<I, O> | undefined;
    if (!tool) {
      throw new UnknownToolError(name);
    }
    const parsed = tool.inputSchema.parse(args);
    return tool.handler(parsed, ctx);
  }

  /**
   * Test-only path to remove a registered tool. Requires the __TEST_ONLY__ symbol
   * to prevent accidental production use.
   */
  unregister(name: string, key: typeof __TEST_ONLY__): void {
    if (key !== __TEST_ONLY__) {
      throw new Error('unregister() requires the __TEST_ONLY__ symbol');
    }
    this.tools.delete(name);
  }
}

/** Duck-type check: a Zod schema has `_def` and `parse`. */
function isZodSchema(value: unknown): boolean {
  return (
    value != null &&
    typeof value === 'object' &&
    typeof (value as { parse?: unknown }).parse === 'function' &&
    '_def' in value
  );
}
