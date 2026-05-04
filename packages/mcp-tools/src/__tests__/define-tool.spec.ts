import { z } from 'zod';
import { defineTool } from '../define-tool.js';
import type { ToolHandlerCtx } from '../types.js';

describe('defineTool', () => {
  it('returns the spec object unchanged', () => {
    const spec = {
      name: 'af_demo',
      description: 'demo',
      inputSchema: z.object({ x: z.number() }),
      destructive: false,
      confirmationRequired: false,
      scopes: ['read:demo'] as const,
      handler: (args: { x: number }) => Promise.resolve(args.x * 2),
    };
    const tool = defineTool(spec);
    expect(tool).toBe(spec);
  });

  it('infers handler arg type from inputSchema (compile-only via satisfies)', () => {
    // This test exists so the satisfies assertion triggers a compiler error
    // if defineTool's inference contract regresses. The runtime body just
    // confirms it executes.
    const tool = defineTool({
      name: 'af_inferred',
      description: '',
      inputSchema: z.object({ count: z.number() }),
      destructive: false,
      confirmationRequired: false,
      scopes: [],
      handler: (args, _ctx: ToolHandlerCtx) => {
        // If inference works, args.count is `number` here without annotation.
        const v: number = args.count;
        return Promise.resolve(v + 1);
      },
    });
    expect(typeof tool.handler).toBe('function');
  });
});
