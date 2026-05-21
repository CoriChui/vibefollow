/**
 * Live e2e test for af_search_docs against the real Mintlify MCP
 * server at docs.vibefollow.com/mcp.
 *
 * Skipped automatically in CI (no network policy) — set
 * `RUN_LIVE_DOCS_MCP=1` to opt in. Useful for local verification
 * after touching the tool.
 */

import { afSearchDocsTool } from './af-search-docs.tool.js';

const LIVE = process.env.RUN_LIVE_DOCS_MCP === '1';

(LIVE ? describe : describe.skip)('af_search_docs (live Mintlify MCP)', () => {
  it('returns grounded hits for an SDK question', async () => {
    const ctx = {
      projectId: 'live-test',
      founderId: 'live-test',
      sessionId: 'live-test',
      services: {} as never,
    } as unknown as Parameters<typeof afSearchDocsTool.handler>[1];

    const result = (await afSearchDocsTool.handler(
      { query: 'how do I install the SDK', topK: 5 },
      ctx,
    )) as {
      rowCount: number;
      results: Array<{ title: string; link: string; page: string; snippet: string }>;
      docsRoot?: string;
      error?: string;
    };

    expect(result.error).toBeUndefined();
    expect(result.rowCount).toBeGreaterThan(0);
    expect(result.results.length).toBeGreaterThan(0);
    expect(result.docsRoot).toBe('https://docs.vibefollow.com');

    // Every hit must carry a real Mintlify URL + non-empty snippet.
    for (const hit of result.results) {
      expect(hit.link).toMatch(/^https:\/\/docs\.vibefollow\.com\//);
      expect(hit.title.length).toBeGreaterThan(0);
      expect(hit.snippet.length).toBeGreaterThan(10);
    }

    // SDK-install query should surface at least one Installation-like page.
    const installHit = result.results.some(
      (h) =>
        /install/i.test(h.title) || /install/i.test(h.page) || /@vibefollow\/sdk/.test(h.snippet),
    );
    expect(installHit).toBe(true);
  }, 15_000);

  it('returns grounded hits for a webhook question', async () => {
    const ctx = {
      projectId: 'live-test',
      founderId: 'live-test',
      sessionId: 'live-test',
      services: {} as never,
    } as unknown as Parameters<typeof afSearchDocsTool.handler>[1];

    const result = (await afSearchDocsTool.handler(
      { query: 'how do webhooks work and how do I verify signatures', topK: 5 },
      ctx,
    )) as {
      rowCount: number;
      results: Array<{ title: string; page: string; snippet: string }>;
      error?: string;
    };

    expect(result.error).toBeUndefined();
    expect(result.rowCount).toBeGreaterThan(0);

    const webhookHit = result.results.some(
      (h) =>
        /webhook|signature/i.test(h.title) ||
        /webhook|signature/i.test(h.page) ||
        /webhook|signature/i.test(h.snippet),
    );
    expect(webhookHit).toBe(true);
  }, 15_000);
});
