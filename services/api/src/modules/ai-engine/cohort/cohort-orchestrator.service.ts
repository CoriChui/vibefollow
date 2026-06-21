/**
 * CohortOrchestrator — entry point when a project's strategy is cohort-based.
 *
 * Replaces the per-user `DraftOrchestrator.run` loop in `TriggerRulesProcessor`
 * for cohort-eligible rules. The per-user path remains for VIP carve-outs and
 * `ALWAYS_PER_USER_RULES` (e.g. payment_failed).
 *
 * Flow per (project, rule, batch of users):
 *   1. Cluster users by `computeCohortSignature`.
 *   2. For each cohort: under a Postgres advisory lock, `findFresh` → on miss,
 *      generate via Anthropic and `upsert`. Either path yields a CohortDraft.
 *   3. For each user in the cohort: materialize a per-recipient `Draft` row
 *      by substituting merge tags into the cohort's body/subject templates.
 *
 * Materialization writes the FULLY-SUBSTITUTED body/subject onto the Draft —
 * the merge-tag form lives on `cohort_drafts` only. This way:
 *   - Each Draft is a complete sendable artifact (no late binding at send)
 *   - Founder edits remain per-draft (don't bleed into the cohort)
 *   - The existing send orchestrator + email renderer work unchanged
 */

import { Inject, Injectable, Logger } from '@nestjs/common';
import { DateTime } from 'luxon';
import { Prisma, type DraftStatus, type TriggerRule, type TrackedUser } from '@prisma/client';
import { parseEnv } from '@ai-revenue-manager/shared';
import { PrismaService } from '../../../database/prisma.service.js';
import { pushOutOfQuietHours } from '../quiet-hours.js';
import { CohortCacheService } from './cohort-cache.service.js';
import {
  CohortDraftGeneratorService,
  CohortGenerationError,
} from './cohort-draft-generator.service.js';
import { HaikuOpenerGeneratorService } from './haiku-opener-generator.service.js';
import { computeCohortSignature, type CohortRelevantUser } from './cohort-signature.js';
import {
  resolveSubstitutions,
  substituteHtml,
  substituteSubject,
  substituteText,
  type MergeTagContext,
} from './merge-tags.js';
import { tagEscalation, type EscalationContext } from '../validators/escalation-tagger.js';
import type { LlmDraftOutput } from '@ai-revenue-manager/shared';

/** Trigger rules that bypass cohort dedup even when project strategy is cohort. */
export const ALWAYS_PER_USER_RULES: ReadonlySet<TriggerRule> = new Set<TriggerRule>([
  'payment_failed',
  'trial_expiring',
]);

export interface CohortProcessInput {
  projectId: string;
  triggerRule: TriggerRule;
  /** Eligible users for this rule, already filtered by upstream guards. */
  users: readonly TrackedUser[];
  /** Project's name + KB facts for cohort generation. */
  project: {
    id: string;
    name: string;
    productFactsBlob: string;
    timezone: string;
    /** Founder's free-text voice & tone instructions from `Setting.voiceInstructions`. */
    voiceInstructions?: string | null;
    /** Project homepage URL used to ground the CTA — passed to the generator so the
     *  CTA guard can reject hallucinated links that don't match the project's domain. */
    homepageUrl?: string | null;
    /**
     * Effective email language as a BCP-47 code (Phase 2) from `Setting.language`.
     * NULL/`en` ⇒ legacy English body. Threaded into the per-call cohort body
     * prompt so non-English projects on the default `cohort_with_opener` strategy
     * get a cohort body in the project language.
     */
    language?: string | null;
  };
  /** Optional founder display name for `{{founder_first_name}}`. */
  founderFirstName?: string | null;
  /**
   * Strategy — either 'cohort_only' (no per-recipient opener) or
   * 'cohort_with_opener' (Lever 3: Haiku opener call per recipient).
   * Defaults to 'cohort_only' for back-compat.
   */
  strategy?: 'cohort_only' | 'cohort_with_opener';
}

export interface CohortProcessResult {
  cohortsHit: number;
  cohortsGenerated: number;
  draftsCreated: number;
  errors: Array<{ signature?: string; userId?: string; err: string }>;
}

@Injectable()
export class CohortOrchestratorService {
  private readonly logger = new Logger(CohortOrchestratorService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CohortCacheService,
    @Inject(CohortDraftGeneratorService)
    private readonly generator: CohortDraftGeneratorService,
    private readonly openerGenerator: HaikuOpenerGeneratorService,
  ) {}

  async processBatch(input: CohortProcessInput): Promise<CohortProcessResult> {
    const result: CohortProcessResult = {
      cohortsHit: 0,
      cohortsGenerated: 0,
      draftsCreated: 0,
      errors: [],
    };

    if (input.users.length === 0) return result;

    // 1. Cluster users by signature.
    const cohorts = new Map<string, TrackedUser[]>();
    for (const user of input.users) {
      const cohortInput = this.toCohortRelevant(user);
      const signature = computeCohortSignature(cohortInput, input.triggerRule);
      const existing = cohorts.get(signature);
      if (existing) {
        existing.push(user);
      } else {
        cohorts.set(signature, [user]);
      }
    }

    this.logger.log(
      {
        projectId: input.projectId,
        rule: input.triggerRule,
        cohorts: cohorts.size,
        users: input.users.length,
      },
      'cohort clustering complete',
    );

    // 2 + 3. For each cohort: findOrGenerate + materialize per-user Drafts.
    for (const [signature, cohortUsers] of cohorts) {
      try {
        const cohort = await this.findOrGenerateCohort(input, signature, cohortUsers);
        if (cohort.cacheHit) {
          result.cohortsHit++;
        } else {
          result.cohortsGenerated++;
        }

        for (const user of cohortUsers) {
          try {
            await this.materializeDraft(input, cohort.id, user, input.strategy ?? 'cohort_only');
            result.draftsCreated++;
          } catch (err) {
            this.logger.error(
              {
                signature,
                userId: user.id,
                err: err instanceof Error ? { message: err.message, stack: err.stack } : err,
              },
              'cohort: materializeDraft failed for user',
            );
            result.errors.push({
              signature,
              userId: user.id,
              err: err instanceof Error ? err.message : String(err),
            });
          }
        }
      } catch (err) {
        this.logger.error(
          {
            signature,
            err: err instanceof Error ? { message: err.message, stack: err.stack } : err,
          },
          'cohort: findOrGenerate or batch failed',
        );
        result.errors.push({
          signature,
          err: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return result;
  }

  /**
   * Find a fresh CohortDraft or generate a new one under an advisory lock.
   * Returns the persisted row's id + whether it was a cache hit (for stats).
   */
  private async findOrGenerateCohort(
    input: CohortProcessInput,
    signature: string,
    cohortUsers: readonly TrackedUser[],
  ): Promise<{ id: string; cacheHit: boolean }> {
    // Pre-lock check — cheap path when many cohorts hit the cache.
    const fresh = await this.cache.findFresh(input.projectId, input.triggerRule, signature);
    if (fresh) return { id: fresh.id, cacheHit: true };

    // Hold advisory lock during the LLM call so concurrent ticks serialize.
    return this.cache.withSignatureLock(input.projectId, input.triggerRule, signature, async () => {
      // Re-check inside the lock — another writer may have populated.
      const insideLock = await this.cache.findFresh(input.projectId, input.triggerRule, signature);
      if (insideLock) return { id: insideLock.id, cacheHit: true };

      // Pick the representative user (MIN by id — deterministic, lock-free).
      const representative = [...cohortUsers].sort((a, b) => a.id.localeCompare(b.id))[0];
      if (!representative) {
        throw new Error('cohort has no users — programmer error');
      }

      let generated;
      try {
        generated = await this.generator.generate({
          projectId: input.projectId,
          project: {
            name: input.project.name,
            productFactsBlob: input.project.productFactsBlob,
            voiceInstructions: input.project.voiceInstructions ?? null,
            homepageUrl: input.project.homepageUrl ?? null,
            language: input.project.language ?? null,
          },
          triggerRule: input.triggerRule,
          representative: this.toCohortRelevant(representative),
        });
      } catch (err) {
        if (err instanceof CohortGenerationError) {
          this.logger.warn(
            { projectId: input.projectId, signature, code: err.code },
            'cohort generation failed — skipping cohort this tick',
          );
        }
        throw err;
      }

      const upserted = await this.cache.upsert({
        projectId: input.projectId,
        triggerRule: input.triggerRule,
        signature,
        subjectTemplate: generated.parsed.subject_template,
        bodyHtmlTemplate: generated.parsed.body_html_template,
        bodyTextTemplate: generated.parsed.body_text_template,
        ctaText: generated.parsed.cta_text,
        ctaUrl: generated.parsed.cta_url,
        reasoning: generated.parsed.reasoning,
        confidence: generated.parsed.confidence,
        prompt: {
          signature,
          triggerRule: input.triggerRule,
          representativeUserId: representative.id,
        },
        retrievedChunks: generated.retrievedChunks,
        llmInputTokens: generated.usage.inputTokens,
        llmCachedInputTokens: generated.usage.cacheReadInputTokens,
        llmCacheCreationTokens: generated.usage.cacheCreationInputTokens,
        llmOutputTokens: generated.usage.outputTokens,
        llmCostMicroUsd: generated.usage.costMicroUsd,
        llmModel: generated.usage.model,
      });

      return { id: upserted.id, cacheHit: false };
    });
  }

  /** Materialize a per-user Draft row by substituting merge tags. */
  private async materializeDraft(
    input: CohortProcessInput,
    cohortDraftId: string,
    user: TrackedUser,
    strategy: 'cohort_only' | 'cohort_with_opener',
  ): Promise<void> {
    const cohort = await this.prisma.cohortDraft.findUniqueOrThrow({
      where: { id: cohortDraftId },
    });

    // Pull setting + project for deadline + founder name.
    const env = parseEnv(process.env);
    const setting = await this.prisma.setting.findUnique({
      where: { projectId: input.projectId },
    });

    // Lever 3 (Phase 2.2) — per-recipient Haiku opener. When the strategy is
    // `cohort_with_opener`, fire one Haiku call per user to produce a single
    // opening sentence grounded in the user's individual event signal. The
    // merge-tag resolver's `{{opener}}` falls back to a deterministic default
    // when the generator returns null (call failure or quality-check rejection),
    // so the cohort body still renders cleanly.
    let openerText: string | null = null;
    let openerCostMicroUsd = 0;
    let openerInputTokens = 0;
    let openerOutputTokens = 0;
    let openerCachedTokens = 0;
    let openerCacheCreationTokens = 0;
    // REQ-101 (cohort plan §3.8): capture the per-recipient opener audit on
    // the Draft so SendOrchestrator can copy it into email_send_logs at
    // send-tx-commit time. `null` on `cohort_only` strategy (no opener call
    // ran) — the corresponding email_send_logs.opener_* columns stay NULL by
    // design in that path.
    let openerAudit: { prompt: string; completion: string; confidence: number | null } | null =
      null;
    if (strategy === 'cohort_with_opener') {
      const recent = await this.prisma.event.findFirst({
        where: { trackedUserId: user.id, projectId: input.projectId },
        orderBy: { occurredAt: 'desc' },
        select: { name: true, occurredAt: true },
      });
      const daysSinceSignup = Math.max(
        0,
        Math.floor((Date.now() - user.createdAt.getTime()) / (1000 * 60 * 60 * 24)),
      );
      const lastEventDaysAgo =
        recent != null
          ? Math.max(
              0,
              Math.floor((Date.now() - recent.occurredAt.getTime()) / (1000 * 60 * 60 * 24)),
            )
          : null;
      const opener = await this.openerGenerator.generate({
        triggerRule: input.triggerRule,
        projectName: input.project.name,
        daysSinceSignup,
        lifecycleStage: String(user.lifecycleStage),
        lastEventName: recent?.name ?? null,
        lastEventDaysAgo,
        brandTone: '', // future: thread BrandProfile.tone_descriptors here
      });
      openerText = opener.text;
      openerCostMicroUsd = opener.usage.costMicroUsd;
      openerInputTokens = opener.usage.inputTokens;
      openerOutputTokens = opener.usage.outputTokens;
      openerCachedTokens = opener.usage.cacheReadInputTokens;
      openerCacheCreationTokens = opener.usage.cacheCreationInputTokens;
      openerAudit = opener.audit;
    }

    const ctx: MergeTagContext = {
      firstName: (user.traits as Record<string, unknown>)?.['first_name'] as string | null,
      displayName: (user.traits as Record<string, unknown>)?.['display_name'] as string | null,
      planName: user.planName,
      email: user.email,
      daysSinceSignup: Math.max(
        0,
        Math.floor((Date.now() - user.createdAt.getTime()) / (1000 * 60 * 60 * 24)),
      ),
      lastActionDone: null, // TODO: thread last-key-action through if available
      keyActionsRemaining: [],
      projectName: input.project.name,
      founderFirstName: input.founderFirstName ?? null,
      ctaUrl: cohort.ctaUrl,
      ctaText: cohort.ctaText,
      opener: openerText,
    };
    const subs = resolveSubstitutions(ctx);

    const subject = substituteSubject(cohort.subjectTemplate, subs);
    const bodyHtml = substituteHtml(cohort.bodyHtmlTemplate, subs);
    const bodyText = substituteText(cohort.bodyTextTemplate, subs);

    // Deadline computation mirrors DraftOrchestrator (quiet-hours-adjusted).
    const deadlineHours = setting?.deadlineHours ?? 24;
    const quietStart = setting?.quietHoursStart ?? 22;
    const quietEnd = setting?.quietHoursEnd ?? 8;
    const projectTz = input.project.timezone;
    const nowUtc = DateTime.utc();
    const adjusted = pushOutOfQuietHours(
      nowUtc.plus({ hours: deadlineHours }),
      projectTz,
      quietStart,
      quietEnd,
    );

    // Per-recipient escalation tagging. Cohort generation already validated
    // content + KB coverage on the body; here we evaluate user-level signals
    // (negative reply history, churn signal, asked-for-human) plus the cohort's
    // own confidence against the env threshold. DoNotSendGate has already
    // filtered out user-level blockers BEFORE reaching the orchestrator —
    // these checks are defence-in-depth.
    const traits = (user.traits ?? {}) as Record<string, unknown>;
    const firstChunkScore =
      Array.isArray(cohort.retrievedChunks) && cohort.retrievedChunks.length > 0
        ? (() => {
            const c = cohort.retrievedChunks[0] as Record<string, unknown> | null;
            const s = c?.['score'];
            return typeof s === 'number' ? s : 0;
          })()
        : 0;
    const escalationParsed: LlmDraftOutput = {
      subject,
      body_html: bodyHtml,
      body_text: bodyText,
      cta_text: cohort.ctaText,
      cta_url: cohort.ctaUrl,
      reasoning: cohort.reasoning,
      confidence: cohort.confidence,
      escalate_to_human: false,
      escalation_reason: null,
    };
    const escalationCtx: EscalationContext = {
      kbCoverageScore: firstChunkScore,
      triggerRule: input.triggerRule,
      userHasNegativeReply: traits['last_reply_sentiment'] === 'negative',
      subscriptionTransition:
        traits['subscription_transition'] === 'paid_to_cancelled' ? 'paid_to_cancelled' : null,
      userAskedForHuman: traits['asked_for_human'] === true,
    };
    const escalation = tagEscalation(
      escalationParsed,
      escalationCtx,
      env.DRAFT_CONFIDENCE_ESCALATION_THRESHOLD,
    );

    const draftStatus: DraftStatus = escalation.escalate ? 'escalated' : 'pending';

    // REQ-101 (cohort plan §3.8): persist the per-recipient opener audit +
    // merge-tag context on the Draft. SendOrchestrator copies these into
    // email_send_logs in the same transaction as the status flip so
    // post-cleanup audit reconstruction does not need to LEFT JOIN the
    // (possibly deleted) cohort_drafts row.
    //
    // Shape:
    //   { opener: { prompt, completion, confidence } | null,
    //     mergeTags: { ... resolved MergeTagContext, with read-back-safe scalars } }
    //
    // `opener` is null on the `cohort_only` strategy (no Haiku call ran), so
    // the three email_send_logs.opener_* columns stay NULL there by design.
    // `mergeTags` is ALWAYS populated — including on cohort_only — because
    // the merge-tag substitution always happens at materialization time.
    const openerContext: Prisma.InputJsonValue = {
      opener: openerAudit,
      mergeTags: serializeMergeTagContext(ctx),
    };

    try {
      await this.prisma.draft.create({
        data: {
          projectId: input.projectId,
          trackedUserId: user.id,
          triggerRule: input.triggerRule,
          status: draftStatus,
          subject,
          bodyHtml,
          bodyText,
          ctaText: cohort.ctaText,
          ctaUrl: cohort.ctaUrl,
          reasoning: cohort.reasoning,
          confidence: cohort.confidence,
          escalateToHuman: false,
          escalationReason: escalation.reason,
          escalationNotes: escalation.notes,
          deadlineAt: adjusted.toJSDate(),
          cohortDraftId,
          generationStrategy: strategy,
          openerContext,
          // Per-recipient drafts inherit the Sonnet cohort cost = 0 (cost is on
          // the cohort row). The opener Haiku call (if any) is recorded here so
          // the cost meter sums it correctly.
          llmInputTokens: openerInputTokens,
          llmCachedInputTokens: openerCachedTokens,
          llmCacheCreationTokens: openerCacheCreationTokens,
          llmOutputTokens: openerOutputTokens,
          llmCostMicroUsd: openerCostMicroUsd,
          llmModel: strategy === 'cohort_with_opener' ? env.ANTHROPIC_CHAT_MODEL : cohort.llmModel,
        },
      });
    } catch (err) {
      // Yield silently to the existing draft when the partial unique index
      // `drafts_inflight_uniq` catches a concurrent materialization for the
      // same (project, user, rule). See draft-orchestrator.service.ts for
      // the per-user-mode counterpart.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const target = err.meta?.target;
        const isInflightConstraint =
          target === 'drafts_inflight_uniq' ||
          (Array.isArray(target) && target.some((t) => String(t).includes('drafts_inflight_uniq')));
        if (isInflightConstraint) {
          this.logger.log(
            {
              projectId: input.projectId,
              trackedUserId: user.id,
              triggerRule: input.triggerRule,
            },
            'Cohort materialization deduplicated by drafts_inflight_uniq',
          );
          return;
        }
      }
      throw err;
    }
  }

  /** Map a Prisma TrackedUser → cohort-signature input. */
  private toCohortRelevant(user: TrackedUser): CohortRelevantUser {
    const traits = (user.traits ?? {}) as Record<string, unknown>;
    return {
      createdAt: user.createdAt,
      lifecycleStage: String(user.lifecycleStage),
      planName: user.planName,
      traitPlan: (traits['plan'] as string | null | undefined) ?? null,
      keyActionsDone: [],
      engagementScore: user.engagementScore,
      teamSize: typeof traits['team_size'] === 'number' ? traits['team_size'] : null,
      locale: (traits['locale'] as string | null | undefined) ?? 'en',
    };
  }
}

/**
 * Serialise a MergeTagContext to a JSON-safe record suitable for storage on
 * `Draft.openerContext.mergeTags` and replay into `EmailSendLog.merge_tag_context`.
 *
 * The resolved view captured here is the SAME data the merge-tag substitution
 * consumes — first_name/display_name/plan_name/etc. — recorded BEFORE escape
 * + length-cap, so the audit row shows what was actually applied.
 */
function serializeMergeTagContext(ctx: MergeTagContext): Prisma.InputJsonObject {
  return {
    firstName: ctx.firstName ?? null,
    displayName: ctx.displayName ?? null,
    planName: ctx.planName ?? null,
    email: ctx.email ?? null,
    daysSinceSignup: ctx.daysSinceSignup,
    lastActionDone: ctx.lastActionDone ?? null,
    keyActionsRemaining: [...ctx.keyActionsRemaining],
    projectName: ctx.projectName,
    founderFirstName: ctx.founderFirstName ?? null,
    ctaUrl: ctx.ctaUrl,
    ctaText: ctx.ctaText,
    opener: ctx.opener ?? null,
  };
}
