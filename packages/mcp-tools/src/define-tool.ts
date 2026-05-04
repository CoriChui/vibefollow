import type { z } from 'zod';
import type { ToolDefinition, ToolDefinitionSpec, ToolHandlerCtx } from './types.js';

/**
 * Type-safe builder for tool specs. The runtime is `return spec` — the value of
 * this helper is its TypeScript inference: `I` is inferred from `spec.inputSchema`
 * so the handler signature gets typed args without manual annotation.
 */
export function defineTool<S extends z.ZodTypeAny, O>(
  spec: Omit<ToolDefinitionSpec<z.infer<S>, O>, 'inputSchema' | 'handler'> & {
    inputSchema: S;
    handler: (args: z.infer<S>, ctx: ToolHandlerCtx) => Promise<O>;
  },
): ToolDefinition<z.infer<S>, O> {
  return spec;
}
