import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { DateTime } from 'luxon';
import { Prisma } from '@prisma/client';
import type { Queue } from 'bullmq';
import { PrismaService } from '../../../database/prisma.service.js';
import { KnowledgeBaseService } from '../knowledge-base.service.js';
import { HomepagePricingFetcher } from './homepage-pricing.fetcher.js';
import { ClaudeExtractionClient } from './claude-extraction.client.js';
import { FounderProfileSynthesisService } from '../synthesis/founder-profile.service.js';
import type { OnboardingImportExtraction } from '@ai-revenue-manager/shared';
import type { UpdateProductFactsDto } from './dto/update-product-facts.dto.js';
import { BrandProfileService } from '../../brand-profile/brand-profile.service.js';
import { QueueName } from '../../../queues/queue-names.js';
import { ONBOARDING_IMPORT_JOB_NAME } from './onboarding-import.constants.js';

export interface AutoImportResult {
  extraction: OnboardingImportExtraction;
  productFactsId: string;
  sourceIds: string[];
}

/** A queued/running row older than this is considered lost (worker crash,
 *  redis flush) and may be re-enqueued by a founder resubmit. Imports
 *  normally finish in ~1 minute. */
const STALE_IMPORT_MS = 10 * 60_000;

@Injectable()
export class OnboardingImportService {
  private readonly logger = new Logger(OnboardingImportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly fetcher: HomepagePricingFetcher,
    private readonly extractor: ClaudeExtractionClient,
    private readonly kb: KnowledgeBaseService,
    private readonly synthesis: FounderProfileSynthesisService,
    // NOTE: type must be `BrandProfileService` (not `BrandProfileService | null`) so
    // TypeScript emits the class as the runtime `design:paramtypes` metadata. With
    // a union type, TS erases the import and Nest sees `Object`, then @Optional()
    // injects undefined and the brand-capture branch silently no-ops.
    @Optional() private readonly brandProfile: BrandProfileService,
    @InjectQueue(QueueName.OnboardingImport) private readonly importQueue: Queue,
  ) {}

  /**
   * Full onboarding auto-import flow:
   *  1. Fetch homepage (hard) + /pricing (soft).
   *  2. Send text to Claude for extraction.
   *  3. Persist ProductFacts.
   *  4. Seed KnowledgeSources (status=auto_imported) for each fetched page.
   *  5. Kick off chunk+embed via KnowledgeBaseService.
   *
   * Brand capture is NOT enqueued here — it's fired from startImport() at POST
   * time so it runs in parallel with the import job rather than after it.
   */
  async autoImport(
    projectId: string,
    homepageUrl: string,
    _founderId?: string,
  ): Promise<AutoImportResult> {
    this.logger.log({ projectId, homepageUrl }, 'Starting onboarding auto-import');

    // 1. Fetch pages — homepage + pricing + same-host crawl
    const { homepageText, pricingText, crawledPages } = await this.fetcher.fetch(homepageUrl);

    // 2. Extract via Claude
    const extraction = await this.extractor.extract({ homepageText, pricingText });

    this.logger.log(
      { projectId, productName: extraction.product_name },
      'Extraction successful — persisting',
    );

    // 3. Persist ProductFacts (upsert: one row per project)
    const now = DateTime.utc().toJSDate();
    const productFacts = await this.prisma.productFacts.upsert({
      where: { projectId },
      create: {
        projectId,
        facts: extraction,
        lastEditedAt: now,
      },
      update: {
        facts: extraction,
        lastEditedAt: now,
      },
    });

    // 4. Seed KnowledgeSources for each fetched page
    const sourceIds: string[] = [];

    const homepageSource = await this.seedAutoImportedSource(projectId, homepageUrl, homepageText);
    sourceIds.push(homepageSource);

    if (pricingText) {
      const pricingUrl = buildPricingUrl(homepageUrl);
      const pricingSource = await this.seedAutoImportedSource(projectId, pricingUrl, pricingText);
      sourceIds.push(pricingSource);
    }

    // 4b. Seed each crawled inner page (/features, /docs, /faq, …).
    //     Seeded in parallel since each one is independent.
    if (crawledPages.length > 0) {
      this.logger.log(
        { projectId, count: crawledPages.length },
        'Seeding crawled inner pages into KB',
      );
      const innerIds = await Promise.all(
        crawledPages.map((page) =>
          this.seedAutoImportedSource(projectId, page.url, page.markdown).catch((err: unknown) => {
            this.logger.warn(
              { projectId, url: page.url, err: String(err) },
              'Failed to seed crawled page — skipping',
            );
            return null;
          }),
        ),
      );
      for (const id of innerIds) {
        if (id) sourceIds.push(id);
      }
    }

    // 4c. Synthesize a founder profile from everything we just crawled.
    //     Best-effort: a thin or unavailable synthesis is non-fatal —
    //     the rest of onboarding (extraction, product facts, brand
    //     capture) doesn't depend on it. The profile gives the
    //     `topic_not_in_kb` gate something to retrieve against when
    //     the founder's own site is light on substance.
    const synthSource = [homepageText, pricingText ?? '', ...crawledPages.map((p) => p.markdown)]
      .filter((s) => s.length > 0)
      .join('\n\n---\n\n');
    try {
      const profileText = await this.synthesis.synthesize({
        projectName: extraction.product_name || 'this product',
        rawMarkdown: synthSource,
      });
      if (profileText) {
        const profileSourceId = await this.seedAutoImportedSource(
          projectId,
          'vibefollow://synthesis/founder-profile',
          profileText,
        );
        sourceIds.push(profileSourceId);
        this.logger.log(
          { projectId, chars: profileText.length },
          'Founder profile synthesis seeded into KB',
        );
      }
    } catch (err) {
      this.logger.warn(
        { projectId, err: String(err) },
        'Founder profile synthesis failed — continuing without it',
      );
    }

    return { extraction, productFactsId: productFacts.id, sourceIds };
  }

  /** Enqueue an async auto-import. Idempotent while a run is in flight. */
  async startImport(
    projectId: string,
    homepageUrl: string,
    founderId: string,
  ): Promise<{ status: string }> {
    const existing = await this.prisma.onboardingImport.findUnique({ where: { projectId } });

    // In-flight guard, but staleness-aware: a queued/running row whose worker
    // crashed (or whose redis was flushed) would otherwise wedge the project
    // forever, since the guard blocks every resubmit. Only honor the guard
    // while the row is fresh; past STALE_IMPORT_MS we treat the run as lost
    // and fall through to re-enqueue (matches the spec's failure-paths promise
    // that a founder resubmit re-enqueues over a lost job).
    if (
      existing &&
      (existing.status === 'queued' || existing.status === 'running') &&
      Date.now() - existing.updatedAt.getTime() < STALE_IMPORT_MS
    ) {
      return { status: existing.status };
    }

    // NOTE (MVP): re-imports after `ready`/`failed`/stale re-seed KB sources for
    // the (possibly new) URL without cleaning up the previous run's sources —
    // they accumulate. No dedup/cleanup sweep exists yet; revisit when adding
    // URL-change handling.
    await this.prisma.onboardingImport.upsert({
      where: { projectId },
      create: { projectId, homepageUrl, status: 'queued', errorMessage: null },
      update: { homepageUrl, status: 'queued', errorMessage: null },
    });

    try {
      await this.importQueue.add(
        ONBOARDING_IMPORT_JOB_NAME,
        { projectId, homepageUrl, founderId },
        {
          attempts: 1,
          // Dedup concurrent double-submits (two POSTs both seeing no row) onto
          // a single job. removeOnComplete/Fail are REQUIRED with a fixed jobId:
          // otherwise a finished job's id lingers in redis and silently swallows
          // every future re-import for this project.
          jobId: projectId,
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    } catch (err) {
      // The row is already `queued`; if the enqueue failed it would stay queued
      // forever and the in-flight guard would block all resubmits. Flip it to
      // `failed` (best-effort) so the founder's resubmit takes the re-enqueue
      // path, then rethrow so the POST surfaces a 500.
      try {
        await this.prisma.onboardingImport.update({
          where: { projectId },
          data: {
            status: 'failed',
            errorMessage: 'Could not start the import — please try again.',
          },
        });
      } catch (writeErr) {
        this.logger.error(
          { projectId, err: String(writeErr) },
          'failed to mark onboarding import failed after enqueue error',
        );
      }
      this.logger.error(
        { projectId, homepageUrl, err: String(err) },
        'onboarding import enqueue failed',
      );
      throw err;
    }

    this.logger.log({ projectId, homepageUrl }, 'onboarding import enqueued');

    // Fire-and-forget brand capture at t=0 — no need to wait for the import job.
    // Idempotent: enqueueCaptureIfNeeded guards on findActive(projectId) === null.
    if (this.brandProfile && founderId) {
      this.brandProfile
        .enqueueCaptureIfNeeded(projectId, homepageUrl, founderId)
        .then((enqueued) => {
          if (enqueued) {
            this.logger.log({ projectId }, 'first-activation brand capture job enqueued');
          }
        })
        .catch((err: unknown) => {
          this.logger.error(
            { projectId, err: String(err) },
            'Failed to enqueue first-activation brand capture',
          );
        });
    }

    return { status: 'queued' };
  }

  /** Status for the reveal's poll. 'none' = never imported (skip path). */
  async getImportStatus(projectId: string): Promise<{ status: string; errorMessage?: string }> {
    const row = await this.prisma.onboardingImport.findUnique({ where: { projectId } });
    if (!row) return { status: 'none' };
    return row.errorMessage
      ? { status: row.status, errorMessage: row.errorMessage }
      : { status: row.status };
  }

  /**
   * Read the persisted ProductFacts for a project. Returns null when the
   * project hasn't been auto-imported yet (no row in product_facts).
   */
  async getProductFacts(projectId: string): Promise<OnboardingImportExtraction | null> {
    const row = await this.prisma.productFacts.findUnique({ where: { projectId } });
    if (!row) return null;
    return row.facts as unknown as OnboardingImportExtraction;
  }

  /**
   * Upsert ProductFacts with founder-corrected data and re-seed a derived KB chunk
   * reflecting the corrected facts as a text source.
   */
  async updateProductFacts(
    projectId: string,
    dto: UpdateProductFactsDto,
  ): Promise<OnboardingImportExtraction> {
    const now = DateTime.utc().toJSDate();

    const dtoFacts = dto as unknown as Prisma.InputJsonValue;
    const updated = await this.prisma.productFacts.upsert({
      where: { projectId },
      create: {
        projectId,
        facts: dtoFacts,
        lastEditedAt: now,
      },
      update: {
        facts: dtoFacts,
        lastEditedAt: now,
      },
    });

    // Re-seed a text KB source with the corrected facts as plain text
    const factsText = buildFactsText(dto);
    await this.kb.addText(projectId, `Product facts (corrected) — ${dto.product_name}`, factsText);

    this.logger.log({ projectId }, 'ProductFacts updated and KB text source re-seeded');

    return updated.facts as unknown as OnboardingImportExtraction;
  }

  // ── Private helpers ─────────────────────────────────────────────────────────

  /** Creates a KnowledgeSource with status=auto_imported, then kicks off chunk+embed. */
  private async seedAutoImportedSource(
    projectId: string,
    url: string,
    text: string,
  ): Promise<string> {
    const source = await this.prisma.knowledgeSource.create({
      data: {
        projectId,
        type: 'url',
        status: 'auto_imported',
        url,
        title: url,
      },
    });

    // Kick off chunk + embed with pre-fetched text (no refetch needed)
    this.kb
      .runIngest(source.id, () => Promise.resolve(text))
      .catch((err: unknown) => {
        this.logger.error(
          { sourceId: source.id, error: String(err) },
          'Auto-import ingest failed for source',
        );
      });

    return source.id;
  }
}

function buildPricingUrl(homepageUrl: string): string {
  return `${homepageUrl.replace(/\/+$/, '')}/pricing`;
}

/** Serialises the extraction/dto into plain text for KB ingestion. */
function buildFactsText(dto: UpdateProductFactsDto): string {
  const lines: string[] = [
    `Product: ${dto.product_name}`,
    `Value Proposition: ${dto.value_prop}`,
    '',
  ];

  if (dto.tariffs.length > 0) {
    lines.push('Pricing Plans:');
    for (const t of dto.tariffs) {
      const price = t.price ? ` (${t.price})` : '';
      lines.push(`  - ${t.name}${price}: ${t.summary}`);
    }
    lines.push('');
  }

  if (dto.features.length > 0) {
    lines.push('Features:');
    for (const f of dto.features) {
      lines.push(`  - ${f.name}: ${f.summary}`);
    }
  }

  return lines.join('\n').trim();
}
