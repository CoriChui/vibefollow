import { z } from 'zod';
import { ToolRegistry, __TEST_ONLY__ } from '../registry.js';
import { defineTool } from '../define-tool.js';
import {
  DuplicateToolError,
  InvalidToolNameError,
  InvalidToolSchemaError,
  UnknownToolError,
} from '../errors.js';
import type { ToolHandlerCtx } from '../types.js';

const ctx: ToolHandlerCtx = {
  projectId: 'p1',
  founderId: 'f1',
  executorKind: 'in-process',
};

const validTool = () =>
  defineTool({
    name: 'af_test_echo',
    description: 'echo arg',
    inputSchema: z.object({ value: z.string() }),
    destructive: false,
    confirmationRequired: false,
    scopes: ['read:test'],
    handler: (args) => Promise.resolve(args.value),
  });

describe('ToolRegistry', () => {
  describe('register', () => {
    it('registers a valid tool retrievable via get + list', () => {
      const r = new ToolRegistry();
      const tool = validTool();
      r.register(tool);
      expect(r.get('af_test_echo')).toBe(tool);
      expect(r.list()).toHaveLength(1);
      expect(r.list()[0]).toBe(tool);
    });

    it('rejects duplicate name with DuplicateToolError (code DUPLICATE_TOOL)', () => {
      const r = new ToolRegistry();
      r.register(validTool());
      try {
        r.register(validTool());
        throw new Error('expected throw');
      } catch (e) {
        expect(e).toBeInstanceOf(DuplicateToolError);
        expect((e as DuplicateToolError).code).toBe('DUPLICATE_TOOL');
      }
    });

    it.each(['list_users', 'AF_list_users', 'af-list-users', 'af_', ''])(
      'rejects invalid name %p with InvalidToolNameError',
      (name) => {
        const r = new ToolRegistry();
        const tool = { ...validTool(), name };
        try {
          r.register(tool);
          throw new Error('expected throw');
        } catch (e) {
          expect(e).toBeInstanceOf(InvalidToolNameError);
          expect((e as InvalidToolNameError).code).toBe('INVALID_TOOL_NAME');
        }
      },
    );

    it('rejects missing inputSchema with InvalidToolSchemaError', () => {
      const r = new ToolRegistry();
      const tool = { ...validTool(), inputSchema: undefined as unknown as z.ZodType };
      expect(() => r.register(tool)).toThrow(InvalidToolSchemaError);
    });

    it('rejects non-Zod inputSchema with InvalidToolSchemaError', () => {
      const r = new ToolRegistry();
      const tool = { ...validTool(), inputSchema: { foo: 1 } as unknown as z.ZodType };
      expect(() => r.register(tool)).toThrow(InvalidToolSchemaError);
    });
  });

  describe('execute', () => {
    it('runs the handler with parsed args + provided ctx', async () => {
      const r = new ToolRegistry();
      const handler = jest.fn((args: { value: string }) =>
        Promise.resolve(args.value.toUpperCase()),
      );
      const tool = defineTool({
        name: 'af_upper',
        description: 'uppercase',
        inputSchema: z.object({ value: z.string() }),
        destructive: false,
        confirmationRequired: false,
        scopes: [],
        handler,
      });
      r.register(tool);
      const result = await r.execute('af_upper', { value: 'hi' }, ctx);
      expect(result).toBe('HI');
      expect(handler).toHaveBeenCalledWith({ value: 'hi' }, ctx);
    });

    it('throws ZodError on invalid args without calling the handler', async () => {
      const r = new ToolRegistry();
      const handler = jest.fn();
      const tool = defineTool({
        name: 'af_strict',
        description: '',
        inputSchema: z.object({ value: z.string() }),
        destructive: false,
        confirmationRequired: false,
        scopes: [],
        handler: handler as never,
      });
      r.register(tool);
      await expect(r.execute('af_strict', { value: 123 }, ctx)).rejects.toThrow();
      expect(handler).not.toHaveBeenCalled();
    });

    it('throws UnknownToolError when name not found', async () => {
      const r = new ToolRegistry();
      await expect(r.execute('af_missing', {}, ctx)).rejects.toThrow(UnknownToolError);
    });
  });

  describe('list', () => {
    it('returns a frozen snapshot', () => {
      const r = new ToolRegistry();
      r.register(validTool());
      const snap = r.list();
      expect(Object.isFrozen(snap)).toBe(true);
    });
  });

  describe('unregister', () => {
    it('removes a tool when given the __TEST_ONLY__ symbol', () => {
      const r = new ToolRegistry();
      r.register(validTool());
      r.unregister('af_test_echo', __TEST_ONLY__);
      expect(r.get('af_test_echo')).toBeUndefined();
    });

    it('throws when called without the __TEST_ONLY__ symbol', () => {
      const r = new ToolRegistry();
      r.register(validTool());
      expect(() => r.unregister('af_test_echo', Symbol() as never)).toThrow();
    });
  });
});
