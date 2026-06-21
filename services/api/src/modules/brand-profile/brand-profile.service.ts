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

import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { lookup } from 'dns/promises';
import { DateTime } from 'luxon';
import type { BrandProfile } from '@prisma/client';
import { ChatSurface } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { AnthropicProvider } from '../ai-engine/anthropic.provider.js';
import { isPrivateIp } from '../../common/geoip/private-ip.js';
import { QueueName } from '../../queues/queue-names.js';
import { extractDomTokens } from './dom-extractor.js';
import { runVisionPass } from './vision-pass.js';
import { runVoicePass } from './voice-pass.js';
import { CostTracker, BrandCaptureBudgetExceeded } from './cost-tracker.js';
import { detectLanguage } from './language-detect.js';
import { BRAND_CAPTURE_JOB_NAME, type BrandCaptureJobPayload } from './brand-capture.types.js';
import { STARTER_EMAIL_JOB_NAME } from '../onboarding-starter/onboarding-starter.constants.js';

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
    @InjectQueue(QueueName.BrandCapture) private readonly brandCaptureQueue: Queue,
    @InjectQueue(QueueName.TemplatePregenerate) private readonly pregenerateQueue: Queue,
    @InjectQueue(QueueName.OnboardingStarterEmail) private readonly starterEmailQueue: Queue,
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

    // ── 4. Vision pass + voice pass (concurrent) ──────────────────────────
    // extractCopy is sync — run it before Promise.all so both async passes
    // can start simultaneously. CostTracker.add() uses plain += on a single
    // JS object; JS is single-threaded so interleaved microtask resolutions
    // still accumulate cost correctly — no atomicity issue.
    const copy = extractCopy(html);
    const [visionResult, voiceResult] = await Promise.all([
      runVisionPass({
        paletteCandidates,
        heroImageBase64,
        anthropic: this.anthropic,
        cost,
      }),
      runVoicePass({
        copy,
        anthropic: this.anthropic,
        cost,
      }),
    ]);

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

    // Enqueue template pre-generation when:
    //  (1) this is the first capture (capturedVersion === 1), OR
    //  (2) the project currently has zero Template rows.
    //
    // (1) covers cold-start: a synchronous first capture via POST
    // /brand-profile/recapture (before any auto-import has run) leaves the
    // project with a BrandProfile but no Templates, and drafts can't render.
    //
    // (2) covers a self-healing case discovered in production: if a founder
    // hits POST /templates/regenerate (which deletes all templates) and the
    // pregen job later fails or is dropped, subsequent recaptures bump
    // capturedVersion past 1 — the old "first activation only" guard then
    // never re-enqueues, leaving the project permanently stuck (BrandProfile
    // populated, zero templates, no automatic recovery).
    //
    // Re-captures with templates already present are intentionally NOT
    // auto-regenerated — the founder uses POST /templates/regenerate when
    // they actually want fresh copy generation against new brand tokens.
    const projectTemplateCount = await this.prisma.template.count({ where: { projectId } });
    const shouldEnqueue = brandProfile.capturedVersion === 1 || projectTemplateCount === 0;
    if (shouldEnqueue) {
      // Self-healing (mirrors the template gate): a crash between profile-save and
      // enqueue, or the old-pipeline deploy window, can leave a project with a
      // brand profile but zero starter rows — recapture must recover it. A
      // redundant enqueue is harmless: generateAll() early-returns when every
      // moment already has a ready row (verified — no extra LLM cost). Kept
      // inside this shouldEnqueue block so the common no-enqueue path pays nothing.
      const starterCount = await this.prisma.onboardingStarterEmail.count({
        where: { projectId },
      });
      const shouldEnqueueStarters = brandProfile.capturedVersion === 1 || starterCount === 0;

      // The two enqueues are independent and failure-isolated: a throw from one
      // add() must NOT prevent the other. capturedVersion has already advanced
      // past 1 by the time we get here, so a swallowed enqueue error has no
      // automatic retry path — we log loudly and let the other job proceed.

      // 1. Starter-email FIRST — this is the founder-facing critical path
      //    (the samples they see in onboarding). Enqueued on first activation
      //    (capturedVersion === 1) OR self-heal (zero starter rows). A
      //    capturedVersion > 1 with starter rows already present does NOT
      //    re-send — those were already delivered on the original activation.
      //    Single enqueue authority: this is the ONLY site that enqueues it.
      if (shouldEnqueueStarters) {
        try {
          await this.starterEmailQueue.add(
            STARTER_EMAIL_JOB_NAME,
            { projectId },
            {
              attempts: 3,
              backoff: { type: 'exponential', delay: 5000 },
              removeOnComplete: 100,
              removeOnFail: 100,
            },
          );
          this.logger.log({ projectId }, 'onboarding-starter-email enqueued (capture path)');
        } catch (err) {
          this.logger.error(
            { projectId, brandProfileId: brandProfile.id, err: String(err) },
            'starter-email enqueue failed on first activation — founder will not receive ' +
              'starter samples without manual requeue',
          );
        }
      }

      // 1b. Email-language detection — write setting.language BEFORE the
      //     template-pregen enqueue so the pregen processor (which resolves
      //     setting.language at generation time) produces an in-language
      //     template from the start. Only runs when language is still NULL —
      //     a founder-set value is NEVER overwritten. Failure-isolated and
      //     fails closed to the universal `en` default, so a detection hiccup
      //     never blocks template generation or onboarding.
      try {
        const setting = await this.prisma.setting.findUnique({
          where: { projectId },
          select: { language: true },
        });
        if (!setting?.language) {
          const voiceTokens = brandProfile.voiceTokens as { voiceSamples?: string[] } | null;
          const voiceSamples = Array.isArray(voiceTokens?.voiceSamples)
            ? voiceTokens.voiceSamples.join(' ')
            : '';
          const sampleText = [copy.headline, copy.subHeadline, copy.cta, voiceSamples]
            .filter((s) => s && s.trim().length > 0)
            .join('\n');
          const detected = await detectLanguage({ sampleText, anthropic: this.anthropic, cost });
          await this.prisma.setting.upsert({
            where: { projectId },
            create: { projectId, language: detected },
            update: { language: detected },
          });
          this.logger.log(
            { projectId, detectedLanguage: detected },
            'email language detected and written to setting',
          );
        }
      } catch (err) {
        this.logger.error(
          { projectId, err: String(err) },
          'email-language detection failed on capture path — project keeps the en default ' +
            'until the founder sets a language',
        );
      }

      // 2. Template-pregen SECOND — runs as a background sibling, NOT a
      //    prerequisite for starters (spec §4). Its own failure is isolated
      //    from the starter enqueue above.
      try {
        await this.pregenerateQueue.add(
          'template-pregenerate',
          {
            projectId,
            brandProfileId: brandProfile.id,
            triggeredBy: brandProfile.capturedVersion === 1 ? 'first_activation' : 'auto_recovery',
          },
          {
            attempts: 3,
            backoff: { type: 'exponential', delay: 5000 },
            removeOnComplete: 100,
            removeOnFail: 100,
          },
        );
        this.logger.log(
          {
            projectId,
            brandProfileId: brandProfile.id,
            capturedVersion: brandProfile.capturedVersion,
            projectTemplateCount,
          },
          'template-pregenerate enqueued (capture path)',
        );
      } catch (err) {
        this.logger.error(
          { projectId, brandProfileId: brandProfile.id, err: String(err) },
          'template-pregenerate enqueue failed on capture path — project may render ' +
            'drafts without pre-generated templates until manual requeue',
        );
      }
    }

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
   * Enqueues a first-activation Brand-Capture job for the given project if no
   * BrandProfile already exists (idempotent). Used by the onboarding hook.
   */
  async enqueueCaptureIfNeeded(
    projectId: string,
    url: string,
    founderId: string,
  ): Promise<boolean> {
    const existing = await this.findActive(projectId);
    if (existing) {
      return false;
    }

    const payload: BrandCaptureJobPayload = {
      projectId,
      url,
      triggeredBy: 'auto',
      founderId,
    };

    await this.brandCaptureQueue.add(BRAND_CAPTURE_JOB_NAME, payload, {
      // Dedup concurrent double-submits: two simultaneous POSTs can both pass the
      // findActive→null window above and reach this add(). A fixed jobId collapses
      // them onto a single capture job (avoids double Anthropic spend and a stray
      // capturedVersion 2). removeOnComplete/Fail are REQUIRED with a fixed jobId:
      // otherwise a finished job's id lingers in redis and silently swallows every
      // future legitimate re-capture for this project (same pattern as
      // importQueue.add in onboarding-import.service.ts).
      jobId: projectId,
      removeOnComplete: true,
      removeOnFail: true,
    });

    this.logger.log({ projectId, url }, 'first-activation brand capture enqueued');
    return true;
  }

  /**
   * Creates a new BrandProfile version from a manual founder override.
   * Always inserts a new row (capturedVersion + 1) rather than updating in place.
   */
  async manualUpdate(
    projectId: string,
    patch: {
      palette?: { primary?: string; secondary?: string; accent?: string; neutral?: string };
      typography?: { display?: string; body?: string; mono?: string };
      voiceTokens?: { tone?: string[]; voiceSamples?: string[] };
      vibe?: 'minimal' | 'branded_card' | 'editorial' | 'plain';
      imageHints?: { hero?: 'photo' | 'illustration' | 'abstract' };
    },
    meta: { founderId: string },
  ): Promise<BrandProfile> {
    const active = await this.findActive(projectId);
    if (!active) {
      throw new NotFoundException('No active brand profile to override; run capture first.');
    }

    const nextVersion = (active.capturedVersion ?? 1) + 1;

    // Deep-merge per top-level field — provided fields win; missing fields fall back to active.
    const activePalette = active.palette as Record<string, string>;
    const activeTypography = active.typography as Record<string, string | undefined>;
    const activeVoiceTokens = active.voiceTokens as {
      tone: string[];
      voiceSamples: string[];
    };
    const activeImageHints = active.imageHints as Record<string, unknown>;

    const mergedPalette = patch.palette
      ? {
          ...activePalette,
          ...Object.fromEntries(Object.entries(patch.palette).filter(([, v]) => v !== undefined)),
        }
      : activePalette;

    const mergedTypography = patch.typography
      ? {
          ...activeTypography,
          ...Object.fromEntries(
            Object.entries(patch.typography).filter(([, v]) => v !== undefined),
          ),
        }
      : activeTypography;

    const mergedVoiceTokens = patch.voiceTokens
      ? {
          tone: patch.voiceTokens.tone ?? activeVoiceTokens.tone,
          voiceSamples: patch.voiceTokens.voiceSamples ?? activeVoiceTokens.voiceSamples,
        }
      : activeVoiceTokens;

    const mergedImageHints = patch.imageHints
      ? {
          ...activeImageHints,
          ...Object.fromEntries(
            Object.entries(patch.imageHints).filter(([, v]) => v !== undefined),
          ),
        }
      : activeImageHints;

    const brandProfile = await this.prisma.$transaction(async (tx) => {
      const bp = await tx.brandProfile.create({
        data: {
          projectId,
          capturedVersion: nextVersion,
          palette: mergedPalette,
          typography: mergedTypography as Record<string, string>,
          voiceTokens: mergedVoiceTokens,
          vibe: patch.vibe ?? active.vibe,
          imageHints: mergedImageHints as Record<string, string>,
          capturedFromUrl: 'manual_edit',
          capturedAt: DateTime.utc().toJSDate(),
          triggeredBy: 'manual',
          rawSnapshot: active.rawSnapshot ?? undefined,
        },
      });

      await tx.agentAction.create({
        data: {
          founderId: meta.founderId,
          projectId,
          surface: ChatSurface.in_app_chat,
          toolName: 'brand_profile_manual_edit',
          status: 'executed',
          argsJson: {
            projectId,
            capturedVersion: nextVersion,
            actor: 'founder',
          },
          afterState: { brandProfileId: bp.id, capturedVersion: nextVersion },
        },
      });

      return bp;
    });

    this.logger.log({ projectId, capturedVersion: nextVersion }, 'brand profile manually updated');

    return brandProfile;
  }

  /**
   * Idempotently enqueues Brand-Capture jobs for all active projects that
   * have no existing BrandProfile row.
   *
   * URL resolution order:
   *   1. project.landingUrl (if the column exists in the future)
   *   2. ProductFacts.facts.homepageUrl / homepage / landingUrl (JSON blob)
   *   3. First auto_imported KnowledgeSource URL for the project
   *   4. Skip (no determinable URL)
   *
   * Rate-limited to 1 enqueue/sec to avoid Anthropic burst spend.
   *
   * @returns { enqueued, skipped } counts
   */
  async backfillAll(): Promise<{ enqueued: number; skipped: number }> {
    let enqueued = 0;
    let skipped = 0;

    const projects = await this.prisma.project.findMany({
      where: { status: 'active' },
      select: {
        id: true,
        founderId: true,
        productFacts: { select: { facts: true } },
        knowledgeSources: {
          where: { status: 'auto_imported', type: 'url', url: { not: null } },
          select: { url: true },
          orderBy: { createdAt: 'asc' },
          take: 1,
        },
      },
    });

    for (const project of projects) {
      // Idempotency: skip if any BrandProfile exists
      const count = await this.prisma.brandProfile.count({ where: { projectId: project.id } });
      if (count > 0) {
        skipped++;
        continue;
      }

      // Resolve URL from available sources
      const url = resolveProjectUrl(project);
      if (!url) {
        this.logger.warn({ projectId: project.id }, 'backfill: no URL determinable — skipping');
        skipped++;
        continue;
      }

      const payload: BrandCaptureJobPayload = {
        projectId: project.id,
        url,
        triggeredBy: 'auto',
        founderId: project.founderId,
      };

      await this.brandCaptureQueue.add(BRAND_CAPTURE_JOB_NAME, payload, {
        removeOnComplete: 100,
        removeOnFail: 100,
      });
      enqueued++;

      this.logger.log({ projectId: project.id, url }, 'backfill: enqueued Brand-Capture job');

      // Rate-limit: 1 enqueue/sec
      await new Promise<void>((resolve) => setTimeout(resolve, 1000));
    }

    this.logger.log({ enqueued, skipped }, 'brand profile backfill complete');
    return { enqueued, skipped };
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

type ProjectForBackfill = {
  id: string;
  founderId: string;
  productFacts: { facts: unknown } | null;
  knowledgeSources: { url: string | null }[];
};

/**
 * Resolves the best available URL for a project from the stored data.
 * Checks ProductFacts JSON blob first, then falls back to auto-imported KnowledgeSources.
 */
function resolveProjectUrl(project: ProjectForBackfill): string | null {
  // 1. Check ProductFacts JSON blob for homepage URL keys
  if (project.productFacts?.facts) {
    const facts = project.productFacts.facts as Record<string, unknown>;
    const url =
      (facts['homepageUrl'] as string | undefined) ??
      (facts['homepage'] as string | undefined) ??
      (facts['landingUrl'] as string | undefined);
    if (url && typeof url === 'string' && url.startsWith('http')) {
      return url;
    }
  }

  // 2. First auto_imported KnowledgeSource URL
  const sourceUrl = project.knowledgeSources[0]?.url;
  if (sourceUrl) {
    return sourceUrl;
  }

  return null;
}
