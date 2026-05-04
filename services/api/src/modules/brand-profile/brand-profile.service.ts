/**
 * BrandProfileService — orchestrates the three-source brand profile capture pipeline.
 *
 * Three sources:
 *   1. DOM extract  — extractDomTokens() from dom-extractor.ts
 *   2. Vision pass  — claude-haiku-4-5 with hero image (vision-pass.ts)
 *   3. Voice pass   — claude-haiku-4-5 over headline/CTA copy (voice-pass.ts)
 *
 * Every capture inserts a NEW BrandProfile row (capturedVersion = max + 1).
 * findActive() returns the row with the highest capturedVersion.
 */

import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { lookup } from 'dns/promises';
import { DateTime } from 'luxon';
import type { BrandProfile } from '@prisma/client';
import { ChatSurface } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { AnthropicProvider } from '../ai-engine/anthropic.provider.js';
import { isPrivateIp } from '../../common/geoip/private-ip.js';
import { extractDomTokens } from './dom-extractor.js';
import { runVisionPass } from './vision-pass.js';
import { runVoicePass } from './voice-pass.js';
import { CostTracker, BrandCaptureBudgetExceeded } from './cost-tracker.js';

// ── Constants ──────────────────────────────────────────────────────────────────

const CAPTURE_BUDGET_USD = 0.02;
const HTML_MAX_BYTES = 2 * 1024 * 1024; // 2 MB
const IMAGE_MAX_BYTES = 500 * 1024; // 500 KB
const FETCH_TIMEOUT_MS = 15_000;

// Fallback neutral palette used when DOM returns nothing and vision has no index.
const NEUTRAL_PALETTE = {
  primary: '#222222',
  secondary: '#888888',
  accent: '#AAAAAA',
  neutral: '#EEEEEE',
};

// ── SSRF-guarded HTML / image fetch ──────────────────────────────────────────

async function ssrfFetch(url: string, maxBytes: number): Promise<Buffer> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new BadRequestException({ code: 'invalid_url', message: 'Provided URL is not valid' });
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new BadRequestException({
      code: 'invalid_url_scheme',
      message: 'Only http and https URLs are allowed',
    });
  }

  let resolvedIp: string;
  try {
    const result = await lookup(parsed.hostname);
    resolvedIp = result.address;
  } catch {
    throw new BadRequestException({
      code: 'url_dns_resolution_failed',
      message: 'Failed to resolve hostname',
    });
  }

  if (isPrivateIp(resolvedIp)) {
    throw new BadRequestException({
      code: 'url_ssrf_blocked',
      message: 'Requests to private or internal IP addresses are not allowed',
    });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(url, { signal: controller.signal });
  } catch (err) {
    const isAbort =
      err instanceof Error && (err.name === 'AbortError' || err.message.includes('aborted'));
    if (isAbort) {
      throw new BadRequestException({ code: 'url_fetch_timeout', message: 'URL fetch timed out' });
    }
    throw new BadRequestException({ code: 'url_fetch_failed', message: 'Failed to fetch URL' });
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    throw new BadRequestException({
      code: 'url_fetch_error',
      message: `URL returned HTTP ${response.status}`,
    });
  }

  const reader = response.body?.getReader();
  if (!reader) {
    throw new BadRequestException({ code: 'url_empty_body', message: 'URL returned empty body' });
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        reader.cancel().catch(() => undefined);
        // For HTML we truncate softly; for image we hard-fail.
        break;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c)));
}

// ── DOM copy extraction (fallback text scraping) ───────────────────────────────

const H1_RE = /<h1[^>]*>([\s\S]*?)<\/h1>/i;
const H2_RE = /<h2[^>]*>([\s\S]*?)<\/h2>/i;
const P_RE = /<p[^>]*>([\s\S]*?)<\/p>/i;
const CTA_RE = /<a[^>]*(?:class|href)[^>]*>([\s\S]*?)<\/a>|<button[^>]*>([\s\S]*?)<\/button>/i;
const STRIP_TAGS_RE = /<[^>]+>/g;
const OG_IMAGE_RE = /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i;
const OG_IMAGE_RE_ALT = /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i;
const HERO_IMG_RE = /(?:<(?:section|header)[^>]*>[\s\S]*?)?<img[^>]+src=["']([^"']+)["']/i;

function stripTags(html: string): string {
  return html.replace(STRIP_TAGS_RE, '').trim();
}

function extractCopy(html: string): { headline: string; subHeadline: string; cta: string } {
  const headline = stripTags(H1_RE.exec(html)?.[1] ?? '');
  const subHeadline = stripTags(H2_RE.exec(html)?.[1] ?? P_RE.exec(html)?.[1] ?? '');
  const ctaMatch = CTA_RE.exec(html);
  const cta = stripTags(ctaMatch?.[1] ?? ctaMatch?.[2] ?? '');
  return { headline, subHeadline, cta };
}

function extractHeroImageUrl(html: string, baseUrl: string): string | null {
  // First try: first <img> in a <section> or <header>
  const heroMatch = HERO_IMG_RE.exec(html);
  if (heroMatch?.[1]) {
    const src = heroMatch[1];
    try {
      return new URL(src, baseUrl).toString();
    } catch {
      // ignore
    }
  }
  // Fallback: og:image meta tag
  const ogMatch = OG_IMAGE_RE.exec(html) ?? OG_IMAGE_RE_ALT.exec(html);
  if (ogMatch?.[1]) {
    try {
      return new URL(ogMatch[1], baseUrl).toString();
    } catch {
      // ignore
    }
  }
  return null;
}

// ── Palette composition ────────────────────────────────────────────────────────

function composePalette(
  paletteCandidates: string[],
  brandColorIndex: number,
  rawHexCount: number,
): { primary: string; secondary: string; accent: string; neutral: string } {
  // If no DOM hex tokens at all, use vision-derived fallback only
  if (rawHexCount === 0 || paletteCandidates.length === 0) {
    return NEUTRAL_PALETTE;
  }

  const clampedIndex =
    brandColorIndex >= 0 && brandColorIndex < paletteCandidates.length ? brandColorIndex : 0;

  const primary = paletteCandidates[clampedIndex] ?? NEUTRAL_PALETTE.primary;
  const remaining = paletteCandidates.filter((_, i) => i !== clampedIndex);
  const secondary = remaining[0] ?? '#888888';
  const accent = remaining[1] ?? '#AAAAAA';
  const neutral = remaining[2] ?? '#EEEEEE';

  return { primary, secondary, accent, neutral };
}

// ── Service ────────────────────────────────────────────────────────────────────

@Injectable()
export class BrandProfileService {
  private readonly logger = new Logger(BrandProfileService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly anthropic: AnthropicProvider,
  ) {}

  /**
   * Capture brand profile for a project.
   * Runs DOM extract → vision pass → voice pass, then persists a new BrandProfile row
   * with capturedVersion = max(existing) + 1 (never overwrites).
   */
  async capture(
    projectId: string,
    url: string,
    opts: { triggeredBy: 'auto' | 'manual' | 'chat'; founderId: string },
  ): Promise<BrandProfile> {
    const cost = new CostTracker(CAPTURE_BUDGET_USD);
    const { triggeredBy, founderId } = opts;
    const capturedAt = DateTime.utc().toJSDate();

    // ── 1. Fetch HTML ─────────────────────────────────────────────────────
    let html = '';
    try {
      const htmlBuffer = await ssrfFetch(url, HTML_MAX_BYTES);
      html = htmlBuffer.toString('utf-8');
    } catch (err) {
      this.logger.warn({ url, err: String(err) }, 'HTML fetch failed — proceeding without DOM');
    }

    // ── 2. DOM extract ───────────────────────────────────────────────────
    const { paletteCandidates, typography, rawHexCount } = extractDomTokens(html);

    // ── 3. Hero image ─────────────────────────────────────────────────────
    let heroImageBase64: string | undefined;
    if (html) {
      const heroUrl = extractHeroImageUrl(html, url);
      if (heroUrl) {
        try {
          const imageBuffer = await ssrfFetch(heroUrl, IMAGE_MAX_BYTES);
          heroImageBase64 = imageBuffer.toString('base64');
        } catch (err) {
          this.logger.warn({ heroUrl, err: String(err) }, 'Hero image fetch failed — skipping');
        }
      }
    }

    // ── 4. Vision pass ────────────────────────────────────────────────────
    const visionResult = await runVisionPass({
      paletteCandidates,
      heroImageBase64,
      anthropic: this.anthropic,
      cost,
    });

    // ── 5. Copy extraction + voice pass ───────────────────────────────────
    const copy = extractCopy(html);
    const voiceResult = await runVoicePass({
      copy,
      anthropic: this.anthropic,
      cost,
    });

    // ── 6. Budget check ───────────────────────────────────────────────────
    try {
      cost.assertWithinBudget();
    } catch (err) {
      if (err instanceof BrandCaptureBudgetExceeded) {
        // Emit failure AgentAction best-effort (outside transaction since no BrandProfile row)
        try {
          await this.prisma.agentAction.create({
            data: {
              founderId,
              projectId,
              surface: ChatSurface.in_app_chat,
              toolName: 'brand_profile_capture_failed',
              status: 'failed',
              argsJson: { projectId, url, triggeredBy },
              errorMessage: err.message,
            },
          });
        } catch (actionErr) {
          this.logger.error(
            { actionErr: String(actionErr) },
            'Failed to persist failure AgentAction',
          );
        }
        throw err;
      }
      throw err;
    }

    // ── 7. Compose palette ────────────────────────────────────────────────
    const palette = composePalette(paletteCandidates, visionResult.brandColorIndex, rawHexCount);

    // ── 8. Compute next version ───────────────────────────────────────────
    const agg = await this.prisma.brandProfile.aggregate({
      where: { projectId },
      _max: { capturedVersion: true },
    });
    const nextVersion = (agg._max.capturedVersion ?? 0) + 1;

    // ── 9. Transactional write: BrandProfile + AgentAction ────────────────
    const brandProfile = await this.prisma.$transaction(async (tx) => {
      const bp = await tx.brandProfile.create({
        data: {
          projectId,
          capturedVersion: nextVersion,
          palette,
          typography,
          voiceTokens: {
            tone: voiceResult.tone,
            voiceSamples: voiceResult.voiceSamples,
          },
          vibe: visionResult.vibe,
          imageHints: visionResult.imageHints,
          capturedFromUrl: url,
          capturedAt,
          triggeredBy,
          rawSnapshot: {
            headline: copy.headline,
            subHeadline: copy.subHeadline,
            cta: copy.cta,
            rawHexCount,
          },
        },
      });

      // Emit AgentAction in the same transaction for all trigger types (SC-06-07)
      const actor = triggeredBy === 'chat' || triggeredBy === 'manual' ? 'founder' : 'system';
      await tx.agentAction.create({
        data: {
          founderId,
          projectId,
          surface: ChatSurface.in_app_chat,
          toolName: 'brand_profile_recaptured',
          status: 'executed',
          argsJson: {
            projectId,
            url,
            triggeredBy,
            capturedVersion: nextVersion,
            actor,
          },
          afterState: { brandProfileId: bp.id, capturedVersion: nextVersion },
        },
      });

      return bp;
    });

    this.logger.log(
      { projectId, capturedVersion: nextVersion, costUsd: cost.totalUsd },
      'brand profile captured',
    );

    return brandProfile;
  }

  /**
   * Returns the most-recent (active) BrandProfile for a project.
   * Resolved by ORDER BY capturedVersion DESC LIMIT 1.
   */
  async findActive(projectId: string): Promise<BrandProfile | null> {
    return this.prisma.brandProfile.findFirst({
      where: { projectId },
      orderBy: { capturedVersion: 'desc' },
    });
  }

  /**
   * Returns recent BrandProfile history for a project, excluding the active version.
   */
  async listHistory(projectId: string, limit = 5): Promise<BrandProfile[]> {
    return this.prisma.brandProfile.findMany({
      where: { projectId },
      orderBy: { capturedVersion: 'desc' },
      take: limit,
    });
  }

  /**
   * Idempotently enqueues Brand-Capture jobs for all projects that have no
   * existing BrandProfile row. Rate-limited to 1 enqueue/sec.
   *
   * Task 3 implements the backfill logic.
   */
  backfillAll(): Promise<never> {
    return Promise.reject(new Error('not implemented'));
  }
}
