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

@Injectable()
export class HomepagePricingFetcher {
  private readonly logger = new Logger(HomepagePricingFetcher.name);

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly markitdown: MarkitdownClient,
  ) {}

  /**
   * Fetches homepage + pricing + up to ~12 inner same-host pages so
   * the auto-imported KB has enough content to ground welcome and
   * follow-up emails. Homepage is a hard requirement; pricing and
   * inner-page failures are soft misses.
   */
  async fetch(homepageUrl: string): Promise<HomepagePricingResult> {
    const timeoutMs = this.config.get('KB_FETCH_TIMEOUT_MS', { infer: true });
    const maxBytes = this.config.get('KB_FETCH_MAX_BYTES', { infer: true });

    // Deep crawl: homepage + ranked inner pages. Homepage failure
    // propagates so the onboarding flow surfaces an error rather
    // than silently importing an empty project.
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

    // Pricing page lives in its own slot in the Claude extraction
    // prompt downstream. If the crawl already grabbed it, reuse;
    // otherwise fire one explicit fetch so older projects whose
    // homepage has no /pricing link still get pricing context.
    const explicitPricingUrl = buildPricingUrl(homepageUrl);
    let pricingText: string | undefined;
    const alreadyCrawled = crawl.pages.find(
      (p) => normalize(p.url) === normalize(explicitPricingUrl),
    );
    if (alreadyCrawled) {
      pricingText = alreadyCrawled.markdown;
    } else {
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
    }

    // Strip the pricing URL out of the crawled-pages list so the
    // caller doesn't seed it twice (once as pricingText, once as a
    // generic crawled page).
    const crawledPages = crawl.pages.filter(
      (p) => normalize(p.url) !== normalize(explicitPricingUrl),
    );

    return { homepageText: crawl.rootMarkdown, pricingText, crawledPages };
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
