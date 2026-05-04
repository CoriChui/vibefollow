/**
 * MCP server bootstrap.
 *
 * Creates an McpServer, registers all tools / resources / prompts, then
 * connects to a StdioServerTransport. Every tool/resource handler is a thin
 * HTTP loopback call to the API via LoopbackHttpClient.
 */

import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { LoopbackHttpClient, LoopbackHttpError } from './loopback/loopback-http.client.js';
import { tools } from './tools/index.js';
import { resources } from './resources/index.js';
import { prompts } from './prompts/index.js';
import { mapHttpErrorToMcp } from './error-mapping.js';

export async function startMcpServer(opts: { apiKey: string; apiBaseUrl: string }): Promise<void> {
  const client = new LoopbackHttpClient({ apiKey: opts.apiKey, baseUrl: opts.apiBaseUrl });
  const server = new McpServer({ name: 'ai-followups', version: '0.0.0' });

  // ── Tools ────────────────────────────────────────────────────────────────
  for (const t of tools) {
    server.registerTool(
      t.name,
      {
        description: t.description,
        // inputSchema accepts AnySchema (z.ZodObject qualifies)
        inputSchema: t.inputSchema,
      },
      async (args): Promise<CallToolResult> => {
        try {
          const result = await client.invokeTool(t.name, args);
          return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
        } catch (err) {
          if (err instanceof LoopbackHttpError) {
            const mapped = mapHttpErrorToMcp(err);
            if (mapped.kind === 'tool_error') {
              return mapped.result;
            }
            // 5xx — surface as thrown error so the SDK serialises as JSON-RPC error
            throw new Error(mapped.error.message);
          }
          throw err;
        }
      },
    );
  }

  // ── Resources ────────────────────────────────────────────────────────────
  for (const r of resources) {
    // Determine if the pattern has {param} placeholders
    const hasParams = r.uriPattern.includes('{');

    if (hasParams) {
      server.registerResource(
        r.name,
        new ResourceTemplate(r.uriPattern, { list: undefined }),
        {
          description: r.description,
          mimeType: r.mimeType ?? 'application/json',
        },
        async (uri) => {
          const contents = await client.readResource(uri.href);
          return {
            contents: [
              {
                uri: contents.uri,
                mimeType: contents.mimeType,
                text: contents.text,
              },
            ],
          };
        },
      );
    } else {
      // Static resource (no params in pattern)
      server.registerResource(
        r.name,
        r.uriPattern,
        {
          description: r.description,
          mimeType: r.mimeType ?? 'application/json',
        },
        async (uri) => {
          const contents = await client.readResource(uri.href);
          return {
            contents: [
              {
                uri: contents.uri,
                mimeType: contents.mimeType,
                text: contents.text,
              },
            ],
          };
        },
      );
    }
  }

  // ── Prompts ──────────────────────────────────────────────────────────────
  for (const p of prompts) {
    // Build a raw shape (Record<string, ZodTypeAny>) — what registerPrompt expects
    const argsShape: Record<string, z.ZodTypeAny> = {};
    for (const arg of p.arguments) {
      const base = z.string().describe(arg.description);
      argsShape[arg.name] = arg.required ? base : base.optional();
    }

    server.registerPrompt(
      p.name,
      {
        description: p.description,
        argsSchema: argsShape,
      },
      (args) => {
        const messages = p.render(args);
        return {
          messages: messages.map((m) => ({
            role: m.role,
            content: { type: 'text' as const, text: m.content },
          })),
        };
      },
    );
  }

  const transport = new StdioServerTransport();
  await server.connect(transport);
}
