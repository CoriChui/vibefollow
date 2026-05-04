/**
 * af_search_kb tool
 *
 * Searches the project knowledge base using semantic similarity.
 * Destructive: false | ConfirmationRequired: false | Scopes: ['read:*']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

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
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { query, topK } = args;

    // Generate embedding for the query
    const embedding = await services.embedding.embedOne(query);

    // Query the RAG service
    const hits = await services.rag.queryTopK(ctx.projectId, embedding, topK);

    return {
      rowCount: hits.length,
      hits: hits.map((h) => ({
        docId: h.sourceId,
        chunkId: h.chunkId,
        score: h.score,
        snippet: h.content,
      })),
    };
  },
});
