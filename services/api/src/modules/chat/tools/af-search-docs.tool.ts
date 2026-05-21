/**
 * af_search_docs tool
 *
 * Searches the public Vibefollow product documentation hosted at
 * https://docs.vibefollow.com. Distinct from `af_search_kb`, which
 * queries the *client's* product KB used for grounding email drafts —
 * this tool is for questions ABOUT Vibefollow itself (SDK install,
 * webhooks, integrations, autopilot, trigger rules, etc.).
 *
 * Source of truth: Mintlify's auto-generated MCP server at
 * `https://docs.vibefollow.com/mcp` (the standard `/mcp` path on a
 * Mintlify-hosted docs site). We POST a JSON-RPC `tools/call` to the
 * server's `search_vibefollow` tool and parse the SSE response back.
 *
 * No auth, no API key — the MCP server is public for public docs.
 * Rate limit: 5,000 req/h per source IP. Our chat dock issues at
 * most a handful of calls per founder per session, far below.
 *
 * Destructive: false | ConfirmationRequired: false | Scopes: ['read:*']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';

const DOCS_MCP_URL = 'https://docs.vibefollow.com/mcp';
const REMOTE_TOOL_NAME = 'search_vibefollow';
const FETCH_TIMEOUT_MS = 8_000;

interface ParsedHit {
  title: string;
  link: string;
  page: string;
  snippet: string;
}

/**
 * Mintlify wraps every JSON-RPC response in a single SSE frame —
 * `event: message\ndata: <json>\n` — even when it could be plain JSON.
 * Pull the first `data:` line off the body and parse it.
 */
function extractSseJson(body: string): unknown {
  for (const rawLine of body.split('\n')) {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (!payload) continue;
    return JSON.parse(payload);
  }
  // Fall back to plain JSON in case Mintlify ever drops the SSE
  // wrapper for short responses.
  return JSON.parse(body);
}

/**
 * The remote tool returns content blocks shaped like:
 *   Title: <heading>
 *   Link: <full URL>
 *   Page: <slug>
 *   Content: <prose>
 * Parse those out so the model gets structured snippets instead of
 * one big text blob.
 */
function parseHit(text: string): ParsedHit {
  const grab = (label: string): string => {
    const re = new RegExp(`^${label}:\\s*(.*?)$`, 'm');
    const m = re.exec(text);
    return m?.[1]?.trim() ?? '';
  };
  // Content is multi-line — take everything after "Content:" to the end.
  const contentStart = text.indexOf('Content:');
  const snippet =
    contentStart >= 0 ? text.slice(contentStart + 'Content:'.length).trim() : text.trim();
  return {
    title: grab('Title'),
    link: grab('Link'),
    page: grab('Page'),
    snippet,
  };
}

export const afSearchDocsTool = defineTool({
  name: 'af_search_docs',
  description:
    "Search the public Vibefollow product documentation (docs.vibefollow.com). USE THIS for any question about how Vibefollow works — SDK installation, webhook endpoints, event schema, integrations (Segment, RudderStack, Postmark), trigger rules, autopilot, audiences, sequences, billing, deliverability, etc. Returns the top matching documentation sections with direct links. DISTINCT from af_search_kb, which queries the founder's OWN product knowledge base for grounding email drafts.",
  destructive: false,
  confirmationRequired: false,
  scopes: ['read:*'] as const,
  inputSchema: z.object({
    query: z
      .string()
      .min(1)
      .describe('Natural language search query about Vibefollow product features'),
    topK: z.coerce
      .number()
      .int()
      .min(1)
      .max(10)
      .default(5)
      .describe('Number of top documentation sections to return'),
  }),
  handler: async (args) => {
    const { query, topK } = args;
    const requestBody = {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: REMOTE_TOOL_NAME,
        arguments: { query },
      },
    };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    let body: string;
    try {
      const res = await fetch(DOCS_MCP_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          // Mintlify's streamable-HTTP MCP transport returns SSE — must
          // advertise we'll accept it or the gateway 406s.
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });
      if (!res.ok) {
        return {
          rowCount: 0,
          results: [],
          error: `docs MCP HTTP ${res.status}`,
        };
      }
      body = await res.text();
    } catch (err) {
      return {
        rowCount: 0,
        results: [],
        error: err instanceof Error ? err.message : 'docs MCP unreachable',
      };
    } finally {
      clearTimeout(timer);
    }

    let envelope: unknown;
    try {
      envelope = extractSseJson(body);
    } catch (err) {
      return {
        rowCount: 0,
        results: [],
        error: `docs MCP parse error: ${err instanceof Error ? err.message : 'unknown'}`,
      };
    }

    const e = envelope as {
      result?: { content?: Array<{ type?: string; text?: string }> };
      error?: { message?: string };
    };
    if (e.error) {
      return { rowCount: 0, results: [], error: e.error.message ?? 'docs MCP error' };
    }
    const blocks = e.result?.content ?? [];
    const hits = blocks
      .filter((b) => b.type === 'text' && typeof b.text === 'string')
      .map((b) => parseHit(b.text as string))
      .slice(0, topK);

    return {
      rowCount: hits.length,
      results: hits,
      docsRoot: 'https://docs.vibefollow.com',
    };
  },
});
