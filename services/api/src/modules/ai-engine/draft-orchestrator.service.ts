/**
 * DraftOrchestrator
 *
 * Per-user pipeline: gate → RAG/LLM → validate → escalate → persist Draft.
 *
 * Invoked by TriggerRulesProcessor for each survivor returned by TriggerEvaluator.
 * One failure per user is isolated — the caller wraps each invocation in a try/catch.
 *
 * Requirements: REQ-040, REQ-042, REQ-046, REQ-047, REQ-053
 */

import { Injectable, Logger } from '@nestjs/common';
import { DateTime } from 'luxon';
import { parseEnv } from '@ai-revenue-manager/shared';
import type { TriggerRule } from '@ai-revenue-manager/shared';
import { Prisma } from '@prisma/client';
import type { DraftStatus } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { IngestService } from '../ingest/ingest.service.js';
import { ClaudeDraftService } from './claude-draft.service.js';
import { SubjectVariantService } from './subject-variant.service.js';
import {
  VoiceFineTuneService,
  type VoiceFineTuneProfile,
} from '../brand-profile/voice-fine-tune.service.js';
import { DraftGenerationError } from './claude-draft.errors.js';
import { computeCostMicroUsd } from './cost-calculator.js';
import { validateDraftContent, tagEscalation } from './validators/index.js';
import type { EscalationContext, ContentViolation } from './validators/index.js';
import { buildSafeModeDraft, isSafeModeRule } from './safe-mode-templates.js';
import { normalizePrimaryUrl } from './normalize-primary-url.js';
import { pickGroundTruthCtaUrl } from '../templates/components/resolve-cta-url.js';
import { doNotSendGate } from './trigger-engine/do-not-send.gate.js';
import type { TrackedUserSnapshot, SettingSnapshot } from './trigger-engine/do-not-send.gate.js';
import { COMPETITORS } from './competitors.js';
import { pushOutOfQuietHours } from './quiet-hours.js';
import type { DraftOrchestrator as DraftOrchestratorContract } from './trigger-engine/trigger-rules.processor.js';

/**
 * Statuses covered by the `drafts_inflight_uniq` partial unique index
 * (see `services/api/prisma/schema.prisma` near line 763). Keep in sync
 * with the migration `20260525_drafts_no_duplicate_inflight`.
 */
const INFLIGHT_DRAFT_STATUSES: DraftStatus[] = [
  'pending',
  'approved',
  'edited',
  'postponed',
  'escalated',
];

/** Result when the draft was persisted (pending or escalated). */
export interface DraftPersistedResult {
  action: 'persisted';
  draftId: string;
  status: 'pending' | 'escalated';
}

/** Result when the do-not-send gate blocked execution. */
export interface DraftSkippedResult {
  action: 'skipped';
  reason: string;
}

/** Result when content validation or LLM generation failed. */
export interface DraftRejectedResult {
  action: 'rejected';
  violations?: ContentViolation[];
  code?: string;
}

/**
 * Result when DB-level dedup (`drafts_inflight_uniq` partial unique index)
 * caught a race — an in-flight draft for this (project, user, rule) already
 * exists. The new tick simply yields to the existing draft; the founder still
 * sees one row in the queue. Distinct from `rejected` because nothing went
 * wrong with the LLM output.
 */
export interface DraftDeduplicatedResult {
  action: 'deduplicated';
  reason: 'inflight_draft_exists';
}

export type DraftOrchestratorResult =
  | DraftPersistedResult
  | DraftSkippedResult
  | DraftRejectedResult
  | DraftDeduplicatedResult;

/** Input shape required by the trigger-engine's AI_ENGINE_DRAFT_ORCHESTRATOR token. */
export interface DraftOrchestratorInput {
  projectId: string;
  trackedUserId: string;
  triggerRule: string;
  /** Optional template override — forwarded from TriggerRuleConfig.templateId for custom_segment rules. */
  templateId?: string;
  /** Optional sequence enrollment ID — set by SequenceTickProcessor when routing a step through the orchestrator. */
  sequenceEnrollmentId?: string;
  /** Optional sequence step ID — set by SequenceTickProcessor alongside sequenceEnrollmentId. */
  sequenceStepId?: string;
}

@Injectable()
export class DraftOrchestrator implements DraftOrchestratorContract {
  private readonly logger = new Logger(DraftOrchestrator.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly claude: ClaudeDraftService,
    private readonly ingestService: IngestService,
    private readonly subjectVariant: SubjectVariantService,
  ) {}

  async run(
    input: DraftOrchestratorInput,
  ): Promise<{ action: 'persisted' | 'skipped' | 'rejected' | 'deduplicated' }> {
    return this._run(input);
  }

  /**
   * Full implementation — returns the richer DraftOrchestratorResult.
   * Callers that need the full result (e.g. tests) can cast the return value.
   */
  async _run(input: DraftOrchestratorInput): Promise<DraftOrchestratorResult> {
    const { projectId, trackedUserId, triggerRule, sequenceEnrollmentId, sequenceStepId } = input;
    const env = parseEnv(process.env);

    // ── Step 1: Load TrackedUser + Project + Setting + ProductFacts ───────────
    const [trackedUser, project] = await Promise.all([
      this.prisma.trackedUser.findUniqueOrThrow({
        where: { id: trackedUserId },
        select: {
          id: true,
          email: true,
          lifecycleStage: true,
          traits: true,
          lastEventAt: true,
          manuallyDisabled: true,
          negativelyRepliedAt: true,
          planName: true,
          planInterval: true,
          planMrr: true,
        },
      }),
      this.prisma.project.findUniqueOrThrow({
        where: { id: projectId },
        select: {
          id: true,
          name: true,
          timezone: true,
          // Founder-entered homepage from onboarding step 1. Used as the
          // canonical CTA target the LLM gets in its prompt — without it
          // Claude has to guess the URL, which historically produced
          // `<a href="#">` placeholders (see VibeSEO 2026-05-27).
          homepageUrl: true,
          // Founder-picked display name for the AI revenue manager
          // (default 'Reese'). Surfaced to Claude as part of the prompt
          // persona.
          assistantName: true,
          setting: true,
          productFacts: true,
          // Founder plan gates the A/B subject-variant feature (Growing+).
          // name + email are also needed for safe-mode fallback templates so
          // the email's sign-off + sender display match the founder identity.
          founder: { select: { plan: true, name: true, email: true } },
          // Voice fine-tune profile (Scale tier) — most-recent brand profile
          // row carries the trained voice. NULL when the founder hasn't
          // uploaded a corpus yet; renderForPrompt returns "" so the prompt
          // stays byte-stable for non-fine-tuned projects.
          brandProfiles: {
            select: { voiceFineTune: true },
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
      }),
    ]);

    const setting = project.setting;
    const productFactsBlob =
      project.productFacts?.facts != null ? JSON.stringify(project.productFacts.facts) : '';

    // ── Step 2: Re-run DoNotSendGate (defensive) ─────────────────────────────
    const snapshot: TrackedUserSnapshot = {
      id: trackedUser.id,
      projectId,
      email: trackedUser.email,
      lifecycleStage: trackedUser.lifecycleStage,
      traits: trackedUser.traits as Record<string, unknown>,
      lastEventAt: trackedUser.lastEventAt,
      manuallyDisabled: trackedUser.manuallyDisabled,
      negativelyRepliedAt: trackedUser.negativelyRepliedAt,
    };

    const settingSnapshot: SettingSnapshot = {
      frequencyPreset: setting?.frequencyPreset ?? 'balanced',
    };

    const dnsResult = await doNotSendGate(snapshot, settingSnapshot, this.prisma);
    if (!dnsResult.pass) {
      this.logger.log(
        {
          projectId,
          trackedUserId,
          reason: dnsResult.reason,
          ...(dnsResult.error ? { error: dnsResult.error } : {}),
        },
        'do-not-send gate blocked user in orchestrator',
      );
      return { action: 'skipped', reason: dnsResult.reason ?? 'gate_blocked' };
    }

    // ── Step 2.5: Pre-flight dedup — bail out BEFORE the Sonnet call ──────────
    // The `drafts_inflight_uniq` partial unique index (see schema.prisma line
    // 763) already prevents a duplicate row at INSERT time, but the catch at
    // step 7 fires *after* `claude.generateDraft()` — every retry of an
    // enrollment whose draft already exists burns another Sonnet call. This
    // pre-flight query short-circuits the orchestrator before any expensive
    // work and is what stops the bleed when a sequence-tick enrollment gets
    // stuck on an existing draft.
    const existingInflight = await this.prisma.draft.findFirst({
      where: {
        projectId,
        trackedUserId,
        triggerRule: triggerRule as TriggerRule,
        status: { in: INFLIGHT_DRAFT_STATUSES },
      },
      select: { id: true },
    });
    if (existingInflight) {
      this.logger.log(
        { projectId, trackedUserId, triggerRule, existingDraftId: existingInflight.id },
        'Pre-flight dedup — in-flight draft exists, skipping LLM call',
      );
      return { action: 'deduplicated', reason: 'inflight_draft_exists' };
    }

    // ── Step 3: Load recent events for prompt context ─────────────────────────
    const recentEvents = await this.ingestService.listRecentEventsForUser(
      projectId,
      trackedUserId,
      20,
    );

    // ── Step 3b: Compute key_actions_done for prompt context ──────────────────
    // The legacy code read `traits.key_actions_done` — but nothing has ever
    // written that trait, so every draft was generated with the prompt
    // value 0 regardless of the user's actual progress. Compute it from
    // the same KeyAction + Event signals the lifecycle service uses
    // (LifecycleService.recomputeForUser: keyAction.eventNames sum
    // >= requiredCount → satisfied).
    const keyActions = await this.prisma.keyAction.findMany({
      where: { projectId },
      select: { eventNames: true, requiredCount: true },
    });
    let keyActionsDoneCount = 0;
    if (keyActions.length > 0) {
      const grouped = await this.prisma.event.groupBy({
        by: ['name'],
        where: { trackedUserId },
        _count: { _all: true },
      });
      const countByName = new Map(grouped.map((r) => [r.name, r._count._all]));
      for (const ka of keyActions) {
        const matched = ka.eventNames.reduce((s, n) => s + (countByName.get(n) ?? 0), 0);
        if (matched >= ka.requiredCount) keyActionsDoneCount += 1;
      }
    }

    // ── Step 4: Generate draft via ClaudeDraftService ─────────────────────────
    const traits = trackedUser.traits as Record<string, unknown>;
    const traitSummary =
      typeof traits['summary'] === 'string' ? traits['summary'] : JSON.stringify(traits);

    const createdAt = trackedUser.lastEventAt ?? new Date();
    const daysSinceSignup = Math.floor(
      DateTime.utc().diff(DateTime.fromJSDate(createdAt, { zone: 'UTC' }), 'days').days,
    );

    // ── Step 3.5: Sequence-step context (only when generating a sequence step) ─
    //
    // Without this Claude has no idea it's writing email N of M. The result is
    // every step in a 3-step welcome sequence reading like "welcome, getting
    // started?" — which makes multi-touch worse than single-shot. Look up:
    //   - the step's 1-indexed position + total step count of the parent
    //     sequence
    //   - the most-recent prior Draft for the same enrolment so the next
    //     email can reference / vary from the previous subject and pacing.
    const sequenceStep = sequenceStepId
      ? await this.loadSequenceStepContext(sequenceStepId, sequenceEnrollmentId ?? null)
      : null;

    let claudeResult: Awaited<ReturnType<ClaudeDraftService['generateDraft']>>;
    try {
      const voiceFineTune =
        (project.brandProfiles[0]?.voiceFineTune as VoiceFineTuneProfile | null | undefined) ??
        null;
      const voiceFineTuneBlock = VoiceFineTuneService.renderForPrompt(voiceFineTune);

      claudeResult = await this.claude.generateDraft({
        projectId,
        project: {
          name: project.name,
          productFactsBlob,
          timezone: project.timezone,
          voiceInstructions: setting?.voiceInstructions ?? null,
          voiceFineTuneBlock: voiceFineTuneBlock.length > 0 ? voiceFineTuneBlock : null,
          primaryUrl: normalizePrimaryUrl(project.homepageUrl),
          assistantName: project.assistantName,
          // Phase 2: effective email language (NULL ⇒ en). The draft subject +
          // body are written in this language; the directive lives on the
          // dynamic user prompt so it never invalidates the cached system block.
          language: setting?.language ?? null,
        },
        trackedUser: {
          lifecycle: trackedUser.lifecycleStage,
          trait_summary: traitSummary,
          // Computed above from KeyAction.eventNames + Event counts —
          // the prior path read `traits.key_actions_done` which was
          // never populated by any producer.
          key_actions_done: keyActionsDoneCount,
          days_since_signup: daysSinceSignup,
          recent_events: recentEvents,
          plan_name: trackedUser.planName,
          plan_interval: trackedUser.planInterval,
          plan_mrr: trackedUser.planMrr,
        },
        triggerRule: triggerRule as TriggerRule,
        ...(sequenceStep ? { sequenceStep } : {}),
      });
    } catch (err) {
      if (err instanceof DraftGenerationError) {
        this.logger.warn({ projectId, trackedUserId, code: err.code }, 'Draft generation failed');
        return { action: 'rejected', code: err.code };
      }
      throw err;
    }

    // `parsed` may be swapped for a safe-mode template below when the
    // LLM draft can't be grounded against a thin KB. Keep retrievedChunks
    // and rawResponse intact for the hallucination log either way.
    let parsed = claudeResult.parsed;
    const { retrievedChunks, rawResponse } = claudeResult;

    // ── Phase-1 cost accounting (cohort plan v2 §3.5). Read Anthropic usage
    // off the rawResponse and precompute the µUSD cost so the cost-meter widget
    // can sum stored values instead of recomputing.
    //
    // SDK contract: `usage.input_tokens` excludes cached reads + cache_creation;
    // those are surfaced as `cache_read_input_tokens` + `cache_creation_input_tokens`.
    // Either field is `undefined` on older SDK builds — fall back to 0.
    // `usage` itself can also be absent in unit-test mocks; guard with `?.`.
    const usage = rawResponse.usage;
    const llmInputTokens = usage?.input_tokens ?? 0;
    const llmOutputTokens = usage?.output_tokens ?? 0;
    const llmCachedInputTokens = usage?.cache_read_input_tokens ?? 0;
    const llmCacheCreationTokens = usage?.cache_creation_input_tokens ?? 0;
    const llmCostMicroUsd = computeCostMicroUsd(env.ANTHROPIC_DRAFT_MODEL, {
      inputTokens: llmInputTokens,
      outputTokens: llmOutputTokens,
      cacheReadInputTokens: llmCachedInputTokens,
      cacheCreationInputTokens: llmCacheCreationTokens,
    });
    const llmModel = env.ANTHROPIC_DRAFT_MODEL;

    // ── Step 4: Validate draft content ────────────────────────────────────────
    const validationResult = validateDraftContent(parsed, retrievedChunks, COMPETITORS);
    if (!validationResult.ok) {
      this.logger.warn(
        { projectId, trackedUserId, violations: validationResult.violations },
        'Draft content validation failed — rejecting without persisting',
      );
      return { action: 'rejected', violations: validationResult.violations };
    }

    // ── Step 5: Tag escalation ────────────────────────────────────────────────
    const traits2 = trackedUser.traits as Record<string, unknown>;
    const kbCoverageScore = retrievedChunks[0]?.score ?? 0;
    const userHasNegativeReply = traits2['last_reply_sentiment'] === 'negative';
    const userAskedForHuman = traits2['asked_for_human'] === true;

    // v0 heuristic: check recent events for paid→cancelled transition.
    // A proper check requires the Reply table (feature 10). For now we check
    // whether the user traits carry an explicit flag, or fall back to null.
    const subscriptionTransition: 'paid_to_cancelled' | null =
      traits2['subscription_transition'] === 'paid_to_cancelled' ? 'paid_to_cancelled' : null;

    const escalationCtx: EscalationContext = {
      kbCoverageScore,
      // Per-rule KB threshold lookup happens inside tagEscalation —
      // welcome / onboarding_stall use a low threshold (0.15) since
      // those emails need almost no product grounding, while
      // conversion_push and friends keep the default 0.4.
      triggerRule,
      userHasNegativeReply,
      subscriptionTransition,
      userAskedForHuman,
    };

    const confidenceThreshold = env.DRAFT_CONFIDENCE_ESCALATION_THRESHOLD;
    let escalation = tagEscalation(parsed, escalationCtx, confidenceThreshold);

    // ── Safe-mode fallback ─────────────────────────────────────────────────
    // When the only thing blocking a non-product-claim email is a thin KB,
    // swap the LLM draft for a hardcoded template instead of escalating
    // forever. Applies to welcome / onboarding_stall / payment_failed —
    // rules whose semantics don't depend on product specifics. Anything
    // else keeps escalating: we'd rather hold a feature-claim email
    // than ship one we couldn't ground.
    if (
      escalation.escalate &&
      escalation.reason === 'topic_not_in_kb' &&
      isSafeModeRule(triggerRule)
    ) {
      const traitsForSafeMode = trackedUser.traits as Record<string, unknown>;
      const firstName =
        (typeof traitsForSafeMode.first_name === 'string' && traitsForSafeMode.first_name) ||
        (typeof traitsForSafeMode.firstName === 'string' && traitsForSafeMode.firstName) ||
        (typeof traitsForSafeMode.name === 'string' ? traitsForSafeMode.name.split(' ')[0] : null);
      parsed = buildSafeModeDraft(triggerRule, {
        firstName,
        founderName: project.founder.name ?? project.founder.email.split('@')[0],
        founderEmail: project.founder.email,
        productName: project.name,
      });
      escalation = { escalate: false, reason: null, notes: null };
      this.logger.log(
        {
          projectId,
          trackedUserId,
          triggerRule,
          kbCoverageScore,
        },
        'safe-mode draft substituted for topic_not_in_kb escalation',
      );
    }

    // ── Step 6: Compute deadline_at with quiet-hours adjustment ──────────────
    const deadlineHours = setting?.deadlineHours ?? 24;
    const quietStart = setting?.quietHoursStart ?? 22;
    const quietEnd = setting?.quietHoursEnd ?? 8;
    const projectTimezone = project.timezone;

    const nowUtc = DateTime.utc();
    const rawDeadline = nowUtc.plus({ hours: deadlineHours });
    const adjustedDeadline = pushOutOfQuietHours(
      rawDeadline,
      projectTimezone,
      quietStart,
      quietEnd,
    );
    const deadlineAt = adjustedDeadline.toJSDate();

    // ── Step 7: Persist Draft ─────────────────────────────────────────────────
    const draftStatus = escalation.escalate ? 'escalated' : 'pending';

    // REQ-101 hallucination-log capture (2026-05-11). Persist the structural
    // prompt context + RAG retrievals that drove THIS draft so the eventual
    // send's hallucination log carries full provenance — even when the caller
    // doesn't pass an explicit hallucinationContext at send time. Shape mirrors
    // the cohort-side denormalization (Phase 4a) for consistent audit-query
    // ergonomics across both generation paths.
    const promptForLog: Prisma.InputJsonValue = {
      triggerRule,
      lifecycle: trackedUser.lifecycleStage,
      traits: trackedUser.traits as Prisma.InputJsonValue,
      planName: trackedUser.planName,
      planInterval: trackedUser.planInterval,
      planMrr: trackedUser.planMrr,
      ...(sequenceEnrollmentId != null ? { sequenceEnrollmentId } : {}),
      ...(sequenceStepId != null ? { sequenceStepId } : {}),
    };
    const retrievedChunksForLog: Prisma.InputJsonValue = retrievedChunks;

    // A/B subject variant — Growing+ plans get a second subject candidate.
    // Failure of the variant call is non-fatal: subjectAlt stays null and
    // the send orchestrator uses the primary subject for 100% of recipients.
    const planAllowsAbTest =
      project.founder.plan === 'growing' ||
      project.founder.plan === 'scale' ||
      project.founder.plan === 'enterprise';
    let subjectAlt: string | null = null;
    if (planAllowsAbTest && parsed.subject) {
      subjectAlt = await this.subjectVariant.generateAlternative({
        primarySubject: parsed.subject,
        bodyText: parsed.body_text,
        triggerRule,
      });
    }

    let draft;
    try {
      draft = await this.prisma.$transaction(async (tx) => {
        return tx.draft.create({
          data: {
            projectId,
            trackedUserId,
            triggerRule: triggerRule as TriggerRule,
            status: draftStatus,
            subject: parsed.subject,
            subjectAlt,
            bodyHtml: parsed.body_html,
            bodyText: parsed.body_text,
            ctaText: parsed.cta_text,
            ctaUrl: pickGroundTruthCtaUrl(parsed.cta_url, project.homepageUrl) ?? parsed.cta_url,
            reasoning: parsed.reasoning,
            confidence: parsed.confidence,
            escalateToHuman: parsed.escalate_to_human,
            escalationReason: escalation.reason,
            escalationNotes: escalation.notes,
            deadlineAt,
            // Phase-1 cost accounting.
            llmInputTokens,
            llmCachedInputTokens,
            llmCacheCreationTokens,
            llmOutputTokens,
            llmCostMicroUsd,
            llmModel,
            // REQ-101 hallucination-log durability.
            prompt: promptForLog,
            retrievedChunks: retrievedChunksForLog,
            ...(sequenceEnrollmentId != null ? { sequenceEnrollmentId } : {}),
            ...(sequenceStepId != null ? { sequenceStepId } : {}),
            ...(input.templateId != null ? { templateId: input.templateId } : {}),
          },
        });
      });
    } catch (err) {
      // P2002 means a concurrent tick (another worker, another replica, or a
      // retry of this one) already created an in-flight draft for this
      // (project, user, rule). Yield to the existing row and short-circuit
      // — generating a second draft would either fail the same constraint
      // again or, worse, end up sent twice. The target check is a guard so we
      // never accidentally swallow a P2002 from an unrelated constraint
      // (idempotency keys, foreign keys, etc.).
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const target = err.meta?.target;
        // Prisma's `meta.target` is sometimes the index name (e.g.
        // `'drafts_inflight_uniq'`) and sometimes the snake_case column list
        // (`['project_id','tracked_user_id','trigger_rule']`). Match both —
        // an unhandled mismatch here re-throws the P2002 and burns another
        // Sonnet call on the next sequence-tick retry.
        const isInflightConstraint =
          target === 'drafts_inflight_uniq' ||
          (Array.isArray(target) &&
            (target.some((t) => String(t).includes('drafts_inflight_uniq')) ||
              (target.includes('project_id') &&
                target.includes('tracked_user_id') &&
                target.includes('trigger_rule'))));
        if (isInflightConstraint) {
          this.logger.log(
            { projectId, trackedUserId, triggerRule },
            'Draft creation deduplicated by drafts_inflight_uniq — another tick already produced one',
          );
          return { action: 'deduplicated', reason: 'inflight_draft_exists' };
        }
      }
      throw err;
    }

    this.logger.log(
      { projectId, trackedUserId, draftId: draft.id, status: draftStatus },
      'Draft persisted',
    );

    // ── Step 8: Return result ─────────────────────────────────────────────────
    return {
      action: 'persisted',
      draftId: draft.id,
      status: draftStatus,
    };
  }

  /**
   * Resolve the runtime context for a sequence step so the LLM can vary its
   * output across consecutive emails in the same enrolment.
   *
   * Returns null on any unexpected lookup failure (missing step, parent
   * sequence not found, etc.) so the orchestrator silently falls back to
   * "no sequence context" — the email still gets sent, it just lacks the
   * "do not repeat the previous opener" guidance.
   */
  private async loadSequenceStepContext(
    sequenceStepId: string,
    sequenceEnrollmentId: string | null,
  ): Promise<{
    stepNumber: number;
    totalSteps: number;
    previousSubject?: string | null;
    hoursSincePreviousStep?: number | null;
  } | null> {
    try {
      const step = await this.prisma.sequenceStep.findUnique({
        where: { id: sequenceStepId },
        select: {
          position: true,
          sequence: { select: { id: true, _count: { select: { steps: true } } } },
        },
      });
      if (!step) return null;

      const stepNumber = step.position + 1; // schema is 0-indexed; humans want 1-indexed.
      const totalSteps = step.sequence._count.steps;

      let previousSubject: string | null = null;
      let hoursSincePreviousStep: number | null = null;
      if (sequenceEnrollmentId && stepNumber > 1) {
        const previous = await this.prisma.draft.findFirst({
          where: { sequenceEnrollmentId },
          orderBy: { createdAt: 'desc' },
          select: { subject: true, createdAt: true },
        });
        if (previous) {
          previousSubject = previous.subject;
          const ms = Date.now() - previous.createdAt.getTime();
          hoursSincePreviousStep = Math.round(ms / 3_600_000);
        }
      }

      return { stepNumber, totalSteps, previousSubject, hoursSincePreviousStep };
    } catch (err) {
      this.logger.warn(
        { sequenceStepId, sequenceEnrollmentId, err: String(err) },
        'failed to load sequence step context — proceeding without it',
      );
      return null;
    }
  }
}
