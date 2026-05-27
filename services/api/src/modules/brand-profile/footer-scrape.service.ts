/**
 * FooterScrapeService — fetches a project's homepage (and a small set of
 * common sub-pages for the mailing-address lookup) and runs the pure
 * extractor in footer-extractor.ts against the HTML.
 *
 * The result is a "we found these" payload the settings UI surfaces with
 * per-field "Use this" buttons. We deliberately do NOT auto-apply: the
 * mailing address in particular is compliance-critical, and the spec
 * (docs/email-footer-2026-05-27.md § Mailing address) requires founder
 * confirmation.
 */

import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import {
  extractFooterCandidates,
  extractMailingAddress,
  type FooterScrapeCandidates,
} from './footer-extractor.js';

const SUBPATHS_FOR_ADDRESS = ['/contact', '/contact-us', '/about', '/privacy', '/terms'];
const FETCH_TIMEOUT_MS = 5_000;
const MAX_HTML_BYTES = 500_000; // 500 KB; anything larger is template bloat we can't parse cheaply.

@Injectable()
export class FooterScrapeService {
  private readonly logger = new Logger(FooterScrapeService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Compose suggestions for the project's settings.email-footer UI. Reads
   * `Project.homepageUrl` (already validated, normalized, and surfaced in
   * onboarding step 1), fetches the homepage + the address-search subpaths
   * concurrently, and reduces the per-page results into a single payload.
   *
   * Errors (DNS, timeout, oversized response) are logged and reduced to
   * null fields — the UI shows nothing rather than failing.
   */
  async suggestForProject(projectId: string): Promise<FooterScrapeCandidates> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { homepageUrl: true },
    });
    if (!project) {
      throw new NotFoundException(`Project ${projectId} not found`);
    }

    // Prefer the founder-managed `Project.homepageUrl` (set in
    // onboarding step 1). Fall back to the most-recent
    // `BrandProfile.capturedFromUrl` when homepageUrl is null — that's
    // where the URL flowed in for pre-2026-05-26 projects (before the
    // homepageUrl column existed), and several existing prod projects
    // (VibeSEO included) still have it set there but not on Project.
    // Without this fallback the suggest endpoint silently returns
    // nothing for those legacy rows.
    let homepage = project.homepageUrl?.trim() ?? '';
    if (!homepage) {
      const recent = await this.prisma.brandProfile.findFirst({
        where: {
          projectId,
          capturedFromUrl: { not: null },
          // Skip 'manual_edit' sentinels — those aren't real URLs.
          NOT: { capturedFromUrl: 'manual_edit' },
        },
        orderBy: { createdAt: 'desc' },
        select: { capturedFromUrl: true },
      });
      homepage = recent?.capturedFromUrl?.trim() ?? '';
    }

    if (!homepage) {
      // Nothing to scrape — settings UI shows empty suggestions and the
      // founder fills in the fields by hand.
      return {
        brandLogoUrl: null,
        brandTagline: null,
        brandSocials: {},
        mailingAddress: null,
      };
    }

    const baseUrl = normalizeUrl(homepage);
    if (!baseUrl) {
      this.logger.warn(
        { projectId, homepage },
        'homepageUrl could not be normalized — skipping scrape',
      );
      return {
        brandLogoUrl: null,
        brandTagline: null,
        brandSocials: {},
        mailingAddress: null,
      };
    }

    // Fetch homepage first; everything else falls out of it.
    const homepageHtml = await this.tryFetch(baseUrl);
    const homepageResult = homepageHtml ? extractFooterCandidates(homepageHtml, baseUrl) : null;

    // Address: try sub-paths in order until one yields a result.
    let address = homepageResult?.mailingAddress ?? null;
    if (!address) {
      for (const subpath of SUBPATHS_FOR_ADDRESS) {
        const url = new URL(subpath, baseUrl).toString();
        const html = await this.tryFetch(url);
        if (!html) continue;
        const candidate = extractMailingAddress(html);
        if (candidate) {
          address = candidate;
          break;
        }
      }
    }

    return {
      brandLogoUrl: homepageResult?.brandLogoUrl ?? null,
      brandTagline: homepageResult?.brandTagline ?? null,
      brandSocials: homepageResult?.brandSocials ?? {},
      mailingAddress: address,
    };
  }

  private async tryFetch(url: string): Promise<string | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        redirect: 'follow',
        headers: {
          // Some sites return a stripped HTML to non-browser UAs. A friendly UA
          // string + Accept header materially raises our hit rate on og:* tags.
          'User-Agent': 'Vibefollow-FooterScrape/1.0 (+https://vibefollow.com)',
          Accept: 'text/html,application/xhtml+xml',
        },
      });
      if (!res.ok) return null;
      const contentType = res.headers.get('content-type') ?? '';
      if (!/text\/html|xhtml/i.test(contentType)) return null;
      // Cap response size — pull the bytes in one read and slice instead of
      // streaming chunks (HTML for footer extraction fits well under 500 KB).
      const text = await res.text();
      return text.slice(0, MAX_HTML_BYTES);
    } catch (err) {
      this.logger.debug({ url, error: String(err) }, 'footer-scrape fetch failed');
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}

function normalizeUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(withProtocol);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!url.hostname.includes('.')) return null;
    return url.toString();
  } catch {
    return null;
  }
}
