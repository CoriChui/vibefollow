/**
 * Same-host site crawler.
 *
 * Starts from a root URL, extracts internal links from the HTML, ranks
 * them by likely value (pricing, features, docs, about, faq beat blog,
 * legal, privacy), then fetches up to N of them through the same
 * markitdown extractor used by `extractFromUrl`. Returns each
 * page's URL paired with its extracted markdown.
 *
 * Why this exists: the typical SaaS founder's KB at onboarding time
 * is a homepage and maybe a pricing page — under 10 KB total. The
 * draft orchestrator's `topic_not_in_kb` gate then blocks almost
 * every generated email. Deep-crawling the founder's own site at
 * import time produces a richer KB for free, without requiring the
 * founder to upload files manually.
 *
 * Boundaries:
 *   - SSRF guard: same DNS-then-private-IP check as `extractFromUrl`.
 *     We hit the network at most `maxPages + 1` times (root + crawls).
 *   - Same-host only: never follows off-domain links.
 *   - Total byte cap: stops fetching once we hit `maxTotalBytes`.
 *   - No JavaScript execution: regex link extraction on raw HTML, so
 *     SPA-only sites (where the homepage is `<div id="root"></div>`)
 *     return zero crawl pages. That's fine — they fall back to
 *     whatever the homepage extraction produced.
 */

import { Logger } from '@nestjs/common';
import { lookup } from 'dns/promises';
import { isPrivateIp } from '../../../common/geoip/private-ip.js';
import type { MarkitdownClient } from './markitdown.client.js';
import { extractFromUrl } from './url.extractor.js';

const logger = new Logger('SiteCrawler');

export interface CrawlOptions {
  /** Max additional pages to fetch beyond the root. Default 12. */
  maxPages: number;
  /** Per-request timeout in ms. */
  timeoutMs: number;
  /** Per-response byte cap. */
  maxBytes: number;
  /**
   * Combined byte budget across all crawled pages (HTML + extracted
   * markdown). Stops crawling once this is exhausted. Default 600 KB.
   */
  maxTotalBytes: number;
}

export interface CrawledPage {
  url: string;
  markdown: string;
}

export interface CrawlResult {
  /** Root URL's extracted markdown (always present unless root fetch failed). */
  rootMarkdown: string;
  /** Additional crawled pages, in ranked-candidate order (high-value paths first). */
  pages: CrawledPage[];
}

/**
 * Path patterns that signal high-value content. URLs whose path
 * matches one of these patterns sort to the front of the crawl queue.
 * Order within the array doesn't matter — we sort by which patterns
 * match, not which one matched first.
 */
const HIGH_VALUE_PATTERNS: RegExp[] = [
  /^\/pricing\b/i,
  /^\/features?\b/i,
  /^\/product(s)?\b/i,
  /^\/docs?\b/i,
  /^\/documentation\b/i,
  /^\/faq\b/i,
  /^\/help\b/i,
  /^\/about\b/i,
  /^\/use[-_]?cases?\b/i,
  /^\/how[-_]it[-_]works\b/i,
  /^\/integrations?\b/i,
  /^\/customers?\b/i,
];

/**
 * Path patterns that signal low-value content. These get deprioritized
 * to the end of the crawl queue. They're not excluded entirely —
 * a small site might only have these and the homepage.
 */
const LOW_VALUE_PATTERNS: RegExp[] = [
  /^\/blog\b/i,
  /^\/news\b/i,
  /^\/press\b/i,
  /^\/legal\b/i,
  /^\/terms\b/i,
  /^\/privacy\b/i,
  /^\/cookies?\b/i,
  /^\/contact\b/i,
  /^\/careers?\b/i,
  /^\/jobs\b/i,
  /\.(pdf|zip|tar|gz|jpg|jpeg|png|gif|svg|ico|woff2?|ttf|otf|eot|mp4|webm|mov)$/i,
];

/**
 * How many inner pages to fetch concurrently. Inner pages are independent,
 * and serial fetching made the founder-facing import crawl take 10-20s on
 * real sites.
 */
const CRAWL_CONCURRENCY = 4;

/**
 * Crawl a site starting from `rootUrl`. Returns the root's markdown
 * plus a ranked list of crawled inner-page markdowns. Soft failures
 * (one bad inner page) don't abort the crawl — they're logged and
 * skipped. The root URL itself is a hard requirement and propagates
 * its error.
 */
export async function crawlSite(
  rootUrl: string,
  opts: CrawlOptions,
  client: MarkitdownClient,
): Promise<CrawlResult> {
  // 1. Fetch the root through markitdown (markdown for the KB) AND raw
  //    HTML (for link discovery). Both go through the SSRF guard. We
  //    intentionally double-fetch instead of caching the HTML because
  //    markitdown handles all the response-streaming + size capping
  //    correctly and is the authoritative content path.
  const rootMarkdown = await extractFromUrl(
    rootUrl,
    { timeoutMs: opts.timeoutMs, maxBytes: opts.maxBytes },
    client,
  );

  let rootHtml: string;
  try {
    rootHtml = await fetchHtml(rootUrl, opts.timeoutMs, opts.maxBytes);
  } catch (err) {
    // If we got markdown but couldn't fetch HTML for link discovery,
    // return the root alone. Better than failing the whole import.
    logger.warn(
      { rootUrl, err: String(err) },
      'crawl: root HTML fetch failed; returning root markdown only',
    );
    return { rootMarkdown, pages: [] };
  }

  // 2. Extract + rank candidate URLs from the HTML.
  const candidates = extractInternalLinks(rootHtml, rootUrl);
  const ranked = rankCrawlCandidates(candidates);

  // 3. Fetch up to maxPages, honoring the combined byte budget.
  //    Batched CRAWL_CONCURRENCY-wide: inner pages are independent.
  //    Up to CRAWL_CONCURRENCY-1 fetches in the final batch may be discarded
  //    when a budget cap hits during assembly; intentional and bounded. The
  //    markitdown sidecar queues concurrent requests (single worker), so
  //    4-wide batches degrade to queuing, not failures.
  const pages: CrawledPage[] = [];
  let bytesUsed = Buffer.byteLength(rootMarkdown, 'utf-8');
  for (let i = 0; i < ranked.length; i += CRAWL_CONCURRENCY) {
    if (pages.length >= opts.maxPages) break;
    if (bytesUsed >= opts.maxTotalBytes) {
      logger.log(
        { rootUrl, fetched: pages.length, bytesUsed },
        'crawl: hit maxTotalBytes; stopping',
      );
      break;
    }
    const batch = ranked.slice(i, i + CRAWL_CONCURRENCY);
    const results = await Promise.all(
      batch.map(async (url) => {
        try {
          const md = await extractFromUrl(
            url,
            { timeoutMs: opts.timeoutMs, maxBytes: opts.maxBytes },
            client,
          );
          return { url, md };
        } catch (err) {
          logger.warn({ url, err: String(err) }, 'crawl: inner page fetch failed; skipping');
          return null;
        }
      }),
    );
    for (const r of results) {
      if (!r) continue;
      if (pages.length >= opts.maxPages) break;
      if (bytesUsed >= opts.maxTotalBytes) break;
      const size = Buffer.byteLength(r.md, 'utf-8');
      // Skip pages whose extracted body is too thin to be useful —
      // mostly empty layouts or boilerplate-only routes.
      if (size < 200) {
        logger.log({ url: r.url, size }, 'crawl: page too thin; skipping');
        continue;
      }
      pages.push({ url: r.url, markdown: r.md });
      bytesUsed += size;
    }
  }

  return { rootMarkdown, pages };
}

/**
 * Same SSRF-guarded fetch as `extractFromUrl`, but returns the raw
 * HTML body instead of running it through markitdown. We need the
 * HTML to extract `<a href>` URLs for crawl link discovery.
 */
async function fetchHtml(url: string, timeoutMs: number, maxBytes: number): Promise<string> {
  const parsed = new URL(url);
  const result = await lookup(parsed.hostname);
  if (isPrivateIp(result.address)) {
    throw new Error(`SSRF blocked: ${parsed.hostname} resolved to ${result.address}`);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  // Drain with the byte cap.
  const reader = response.body?.getReader();
  if (!reader) throw new Error('empty body');
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        reader.cancel().catch(() => undefined);
        throw new Error(`response exceeds ${maxBytes} bytes`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf-8');
}

/**
 * Pull every `<a href="...">` URL out of HTML, resolve relative to
 * the root, filter to same-host and dedup. Returns absolute URLs.
 *
 * Regex parse vs cheerio: we don't need true HTML parsing here —
 * malformed HTML produces a few junk URLs that the URL constructor
 * then rejects. Adds zero dependencies vs. installing a parser.
 */
export function extractInternalLinks(html: string, rootUrl: string): string[] {
  const rootHost = new URL(rootUrl).host;
  const hrefRegex = /<a\s[^>]*href\s*=\s*["']([^"']+)["']/gi;
  const seen = new Set<string>();
  const results: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = hrefRegex.exec(html)) !== null) {
    const raw = m[1].trim();
    if (!raw) continue;
    // Skip anchors and javascript: / mailto: schemes outright.
    if (raw.startsWith('#') || raw.startsWith('mailto:') || raw.startsWith('javascript:')) continue;
    let absolute: URL;
    try {
      absolute = new URL(raw, rootUrl);
    } catch {
      continue;
    }
    if (absolute.host !== rootHost) continue;
    if (absolute.protocol !== 'http:' && absolute.protocol !== 'https:') continue;
    // Strip the fragment so /pricing and /pricing#enterprise dedupe.
    absolute.hash = '';
    const canonical = absolute.toString();
    if (canonical === rootUrl) continue; // never re-crawl the root
    if (seen.has(canonical)) continue;
    seen.add(canonical);
    results.push(canonical);
  }
  return results;
}

/**
 * Rank crawl candidates by likely-value of their paths. High-value
 * patterns (/pricing, /docs, /features) go first; low-value
 * (/blog, /legal, /privacy + binary downloads) go last; the rest
 * keep their discovery order.
 */
export function rankCrawlCandidates(urls: readonly string[]): string[] {
  const enriched = urls.map((url, originalIndex) => {
    const path = new URL(url).pathname;
    const high = HIGH_VALUE_PATTERNS.some((re) => re.test(path));
    const low = LOW_VALUE_PATTERNS.some((re) => re.test(path));
    // High beats neutral beats low. Stable within each tier.
    const tier = high ? 0 : low ? 2 : 1;
    return { url, tier, originalIndex };
  });
  enriched.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    return a.originalIndex - b.originalIndex;
  });
  return enriched.map((e) => e.url);
}
