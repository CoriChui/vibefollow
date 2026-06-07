import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { extractFromUrl } from '../extractors/url.extractor.js';
import { crawlSite, type CrawledPage } from '../extractors/site-crawler.js';
import { MarkitdownClient } from '../extractors/markitdown.client.js';
import type { Env } from '@ai-revenue-manager/shared';

export interface HomepagePricingResult {
  homepageText: string;
  pricingText?: string;
  /**
   * Same-host pages discovered by the deep crawl (excluding the
   * homepage and the explicit pricing URL). Each entry carries its
   * absolute URL + extracted markdown so the caller can seed each
   * as its own KnowledgeSource. May be empty when the homepage has
   * no internal links (SPA-only sites).
   */
  crawledPages: CrawledPage[];
}

/** Result of the critical-path fetch: homepage + best-effort pricing only.
 *  Does NOT include crawled inner pages — those arrive via crawlInner(). */
export interface CoreFetchResult {
  homepageText: string;
  pricingText?: string;
}

export { type CrawledPage };

@Injectable()
export class HomepagePricingFetcher {
  private readonly logger = new Logger(HomepagePricingFetcher.name);

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly markitdown: MarkitdownClient,
  ) {}

  /**
   * Critical-path fetch: homepage (hard requirement) + best-effort /pricing.
   * Returns only the root and pricing texts so the caller can immediately
   * start Claude extraction without waiting for the inner crawl.
   *
   * NOTE: crawlInner() also calls crawlSite(), which re-fetches the root URL
   * (one markitdown pass for content + one raw HTML pass for link discovery).
   * That extra root fetch is the intentional price of running extraction and
   * the inner crawl in parallel — correctness over micro-optimization.
   */
  async fetchCore(homepageUrl: string): Promise<CoreFetchResult> {
    const timeoutMs = this.config.get('KB_FETCH_TIMEOUT_MS', { infer: true });
    const maxBytes = this.config.get('KB_FETCH_MAX_BYTES', { infer: true });

    // Homepage is a hard requirement — propagate its failure so the caller
    // can surface an error rather than silently producing an empty import.
    const homepageText = await extractFromUrl(
      homepageUrl,
      { timeoutMs, maxBytes },
      this.markitdown,
    );

    // Pricing page is best-effort — a 404 or network error is non-fatal.
    const explicitPricingUrl = buildPricingUrl(homepageUrl);
    let pricingText: string | undefined;
    try {
      pricingText = await extractFromUrl(
        explicitPricingUrl,
        { timeoutMs, maxBytes },
        this.markitdown,
      );
    } catch (err: unknown) {
      this.logger.warn(
        { pricingUrl: explicitPricingUrl, error: String(err) },
        'Pricing page fetch failed — continuing without it',
      );
      pricingText = undefined;
    }

    return { homepageText, pricingText };
  }

  /**
   * Background crawl: same-host inner pages discovered from the homepage.
   * Runs concurrently with extraction — the caller starts both in parallel.
   *
   * NOTE: crawlSite() internally re-fetches the root URL (for markdown + HTML
   * link discovery). This is a deliberate duplicate of the fetchCore() root
   * fetch, accepted so that extraction can start without waiting for the crawl.
   */
  async crawlInner(homepageUrl: string): Promise<CrawledPage[]> {
    const timeoutMs = this.config.get('KB_FETCH_TIMEOUT_MS', { infer: true });
    const maxBytes = this.config.get('KB_FETCH_MAX_BYTES', { infer: true });

    const crawl = await crawlSite(
      homepageUrl,
      {
        maxPages: 12,
        timeoutMs,
        maxBytes,
        maxTotalBytes: 600 * 1024, // 600 KB combined budget
      },
      this.markitdown,
    );

    // Strip the explicit pricing URL from the crawled pages so the caller
    // doesn't seed it twice (once as pricingText, once as a generic page).
    const explicitPricingUrl = buildPricingUrl(homepageUrl);
    return crawl.pages.filter((p) => normalize(p.url) !== normalize(explicitPricingUrl));
  }

  /**
   * Full fetch: homepage + pricing + inner crawl in one call.
   * Kept for callers that don't need the critical-path / background split.
   * Internally calls fetchCore() and crawlInner() concurrently via Promise.all.
   *
   * @deprecated Prefer fetchCore() + crawlInner() run in parallel via Promise.all.
   */
  async fetch(homepageUrl: string): Promise<HomepagePricingResult> {
    const [{ homepageText, pricingText }, crawledPages] = await Promise.all([
      this.fetchCore(homepageUrl),
      this.crawlInner(homepageUrl).catch((err: unknown) => {
        this.logger.warn(
          { homepageUrl, error: String(err) },
          'Inner crawl failed in fetch() — returning empty crawledPages',
        );
        return [] as CrawledPage[];
      }),
    ]);

    return { homepageText, pricingText, crawledPages };
  }
}

/** Builds the /pricing URL from the homepage URL, normalising trailing slashes. */
function buildPricingUrl(homepageUrl: string): string {
  const base = homepageUrl.replace(/\/+$/, '');
  return `${base}/pricing`;
}

/** Lower-case + strip trailing slash for URL equality. */
function normalize(u: string): string {
  return u.toLowerCase().replace(/\/+$/, '');
}
