/**
 * af_search_kb tool (MCP transport-layer definition)
 *
 * Schema must stay in parity with:
 *   services/api/src/modules/chat/tools/af-search-kb.tool.ts
 *
 * The handler is never called directly — the MCP bootstrap uses the
 * loopback HTTP client to dispatch to the API.
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';

export const afSearchKbTool = defineTool({
  name: 'af_search_kb',
  description:
    'Search the project knowledge base for relevant content using semantic similarity. Returns the top matching document snippets.',
  destructive: false,
  confirmationRequired: false,
  scopes: ['read:*'] as const,
  inputSchema: z.object({
    query: z.string().min(1).describe('Natural language search query'),
    topK: z.coerce
      .number()
      .int()
      .min(1)
      .max(20)
      .default(5)
      .describe('Number of top results to return'),
  }),
  handler: () => {
    return Promise.reject(
      new Error('Loopback: this handler is never called in MCP transport mode'),
    );
  },
});
