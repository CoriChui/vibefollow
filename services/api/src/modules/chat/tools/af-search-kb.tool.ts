/**
 * af_search_kb tool
 *
 * Searches the FOUNDER'S OWN product knowledge base — the docs they
 * ingested during onboarding (their pricing page, value-prop pages,
 * FAQ, feature pages) — via pgvector semantic similarity. This is
 * the same KB the draft-orchestrator uses to ground lifecycle email
 * generation. Scoped to ctx.projectId.
 *
 * NOT the same surface as `af_search_docs`, which queries
 * Vibefollow's OWN product documentation at docs.vibefollow.com.
 * Asymmetric descriptions used to nudge the model toward
 * af_search_docs for any Vibefollow-product question; this one is
 * explicit about ownership so the model picks the right tool for
 * founder-company queries.
 *
 * Destructive: false | ConfirmationRequired: false | Scopes: ['read:*']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afSearchKbTool = defineTool({
  name: 'af_search_kb',
  description:
    "Search the FOUNDER'S OWN product knowledge base — the docs THEY ingested during onboarding about THEIR company / product (their pricing page, their feature pages, their FAQs, their value-prop content). USE THIS for any question about the founder's own product — 'summarise our pricing', 'what does our value prop say', 'find content about feature X in our docs', 'what does our FAQ say about cancellations'. Returns the top matching snippets via semantic similarity. DISTINCT from af_search_docs, which queries Vibefollow's OWN platform documentation (how Vibefollow works as a product) — NEVER use af_search_kb for questions about Vibefollow itself.",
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
