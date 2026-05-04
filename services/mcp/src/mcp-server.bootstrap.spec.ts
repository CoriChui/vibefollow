/**
 * mcp-server.bootstrap.spec.ts — smoke test
 *
 * Boots the MCP server with an in-memory transport and a mock LoopbackHttpClient,
 * then verifies that all expected tools, resources, and prompts are advertised
 * via the MCP protocol.
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { tools } from './tools/index.js';
import { resources } from './resources/index.js';
import { prompts } from './prompts/index.js';
import { mapHttpErrorToMcp } from './error-mapping.js';
import { LoopbackHttpError } from './loopback/loopback-http.client.js';

// ── Build an in-process server (mirrors startMcpServer but injects a stub client) ──

function buildServer(): McpServer {
  const server = new McpServer({ name: 'ai-followups', version: '0.0.0' });

  // Stub invokeTool — never actually called in list operations
  const stubInvoke = (_name: string, _args: unknown): Promise<unknown> => Promise.resolve({});
  const stubRead = (_uri: string): Promise<{ uri: string; mimeType: string; text: string }> =>
    Promise.resolve({ uri: _uri, mimeType: 'application/json', text: '{}' });

  // Tools
  for (const t of tools) {
    server.registerTool(
      t.name,
      { description: t.description, inputSchema: t.inputSchema },
      async (args): Promise<CallToolResult> => {
        try {
          const result = await stubInvoke(t.name, args);
          return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
        } catch (err) {
          if (err instanceof LoopbackHttpError) {
            const mapped = mapHttpErrorToMcp(err);
            if (mapped.kind === 'tool_error') return mapped.result;
            throw new Error(mapped.error.message);
          }
          throw err;
        }
      },
    );
  }

  // Resources
  for (const r of resources) {
    const hasParams = r.uriPattern.includes('{');
    if (hasParams) {
      server.registerResource(
        r.name,
        new ResourceTemplate(r.uriPattern, { list: undefined }),
        { description: r.description, mimeType: r.mimeType ?? 'application/json' },
        async (uri) => {
          const contents = await stubRead(uri.href);
          return {
            contents: [{ uri: contents.uri, mimeType: contents.mimeType, text: contents.text }],
          };
        },
      );
    } else {
      server.registerResource(
        r.name,
        r.uriPattern,
        { description: r.description, mimeType: r.mimeType ?? 'application/json' },
        async (uri) => {
          const contents = await stubRead(uri.href);
          return {
            contents: [{ uri: contents.uri, mimeType: contents.mimeType, text: contents.text }],
          };
        },
      );
    }
  }

  // Prompts
  for (const p of prompts) {
    const argsShape: Record<string, z.ZodTypeAny> = {};
    for (const arg of p.arguments) {
      const base = z.string().describe(arg.description);
      argsShape[arg.name] = arg.required ? base : base.optional();
    }
    server.registerPrompt(p.name, { description: p.description, argsSchema: argsShape }, (args) => {
      const messages = p.render(args);
      return {
        messages: messages.map((m) => ({
          role: m.role,
          content: { type: 'text' as const, text: m.content },
        })),
      };
    });
  }

  return server;
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe('MCP server bootstrap (smoke)', () => {
  let client: Client;
  let server: McpServer;

  beforeEach(async () => {
    server = buildServer();
    client = new Client({ name: 'test-client', version: '0.0.0' });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
  });

  afterEach(async () => {
    await client.close();
    await server.close();
  });

  describe('tools/list', () => {
    it('advertises all 4 expected tools', async () => {
      const { tools: listed } = await client.listTools();
      const names = listed.map((t) => t.name);
      expect(names).toContain('af_list_users');
      expect(names).toContain('af_get_user_profile');
      expect(names).toContain('af_get_metrics');
      expect(names).toContain('af_search_kb');
    });

    it('tool count matches the tools array', async () => {
      const { tools: listed } = await client.listTools();
      expect(listed).toHaveLength(tools.length);
    });
  });

  describe('resources/list', () => {
    it('advertises at least the static af://projects resource', async () => {
      const { resources: listed } = await client.listResources();
      // Only static resources appear in list without a list callback
      const uris = listed.map((r) => r.uri);
      expect(uris).toContain('af://projects');
    });
  });

  describe('prompts/list', () => {
    it('advertises all 2 expected prompts', async () => {
      const { prompts: listed } = await client.listPrompts();
      const names = listed.map((p) => p.name);
      expect(names).toContain('af_summarize_my_week');
      expect(names).toContain('af_audit_user_lifecycle');
    });

    it('prompt count matches the prompts array', async () => {
      const { prompts: listed } = await client.listPrompts();
      expect(listed).toHaveLength(prompts.length);
    });
  });
});
