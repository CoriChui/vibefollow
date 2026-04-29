import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { extractFromUrl } from '../extractors/url.extractor.js';
import { MarkitdownClient } from '../extractors/markitdown.client.js';
import type { Env } from '@ai-revenue-manager/shared';

export interface HomepagePricingResult {
  homepageText: string;
  pricingText?: string;
}

@Injectable()
export class HomepagePricingFetcher {
  private readonly logger = new Logger(HomepagePricingFetcher.name);

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly markitdown: MarkitdownClient,
  ) {}

  /**
   * Fetches homepage text (hard error on failure) and pricing page text (soft miss on failure).
   * Uses the shared SSRF-guarded URL extractor for both fetches.
   */
  async fetch(homepageUrl: string): Promise<HomepagePricingResult> {
    const timeoutMs = this.config.get('KB_FETCH_TIMEOUT_MS', { infer: true });
    const maxBytes = this.config.get('KB_FETCH_MAX_BYTES', { infer: true });

    // Homepage is a hard requirement — let the error propagate to the caller.
    const homepageText = await extractFromUrl(
      homepageUrl,
      { timeoutMs, maxBytes },
      this.markitdown,
    );

    // Pricing page is best-effort — any failure becomes a soft miss.
    const pricingUrl = buildPricingUrl(homepageUrl);
    let pricingText: string | undefined;

    try {
      pricingText = await extractFromUrl(pricingUrl, { timeoutMs, maxBytes }, this.markitdown);
    } catch (err: unknown) {
      this.logger.warn(
        { pricingUrl, error: String(err) },
        'Pricing page fetch failed — continuing without it',
      );
      pricingText = undefined;
    }

    return { homepageText, pricingText };
  }
}

/** Builds the /pricing URL from the homepage URL, normalising trailing slashes. */
function buildPricingUrl(homepageUrl: string): string {
  const base = homepageUrl.replace(/\/+$/, '');
  return `${base}/pricing`;
}
