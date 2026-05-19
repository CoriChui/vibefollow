/**
 * TriggerEvaluator service.
 *
 * Orchestrates rule matchers by reading enabled TriggerRuleConfig rows for a project,
 * ordered by priority ASC. Each config's predicateJson is deserialized and passed to the
 * appropriate standard matcher from STANDARD_RULE_MATCHERS. All rule kinds — including
 * custom_segment — are dispatched via STANDARD_RULE_MATCHERS.
 *
 * After matching, applies do-not-send gate and frequency-preset gate per matched user.
 * Returns the list of survivors that are eligible for draft generation.
 *
 * Seam note: this evaluator RETURNS survivors; the processor's job loop
 * calls DraftOrchestrator.run() per survivor (see trigger-rules.processor.ts).
 */

import { Injectable, Logger } from '@nestjs/common';
import { TriggerRule, TriggerRuleKind } from '@ai-revenue-manager/shared';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service.js';
import { STANDARD_RULE_MATCHERS } from './rules/index.js';
import { doNotSendGate, TrackedUserSnapshot } from './do-not-send.gate.js';
import { frequencyPresetGate } from './frequency-preset.gate.js';
import { compilePredicate } from '../../trigger-rules/dsl/compile-predicate.js';

export interface EvaluatorSurvivor {
  trackedUserId: string;
  rule: TriggerRule;
  /**
   * The TriggerRuleConfig row id that produced the match. Used by the
   * processor to look up an attached Sequence (Sequence.triggerRuleConfigId)
   * and decide whether to enrol the user into a multi-touch sequence
   * instead of single-shot draft generation.
   */
  triggerRuleConfigId: string;
  /** Optional templateId from TriggerRuleConfig — forwarded to DraftOrchestrator for custom rules. */
  templateId?: string;
}

@Injectable()
export class TriggerEvaluator {
  private readonly logger = new Logger(TriggerEvaluator.name);

  constructor(private readonly prisma: PrismaService) {}

  async evaluateProject(projectId: string): Promise<EvaluatorSurvivor[]> {
    // Load setting (may be absent — defaults applied below).
    const setting = await this.prisma.setting.findUnique({
      where: { projectId },
    });

    const frequencyPreset: 'lite' | 'balanced' | 'aggressive' =
      setting?.frequencyPreset ?? 'balanced';
    const settingSnapshot = { frequencyPreset };

    // Load enabled TriggerRuleConfig rows ordered by priority ASC.
    const ruleConfigs = await this.prisma.triggerRuleConfig.findMany({
      where: { projectId, enabled: true },
      orderBy: { priority: 'asc' },
    });

    // Track which users have already been matched by a higher-priority rule
    // to avoid duplicate drafts in a single tick.
    const matchedUserIds = new Set<string>();
    const survivors: EvaluatorSurvivor[] = [];

    for (const config of ruleConfigs) {
      const kind: TriggerRuleKind = config.kind;

      const matcher = STANDARD_RULE_MATCHERS[kind];
      if (!matcher) {
        this.logger.warn({ projectId, kind }, 'no matcher registered for rule kind — skipping');
        continue;
      }

      const predicate = config.predicateJson as Record<string, unknown>;

      let matches: Array<{ trackedUserId: string; ruleName: string }>;

      try {
        matches = await matcher({ projectId, predicate: predicate as never, prisma: this.prisma });
      } catch (err) {
        this.logger.warn({ projectId, kind, err }, 'rule matcher threw — skipping rule');
        continue;
      }

      // If the config references an Audience, compose the audience's compiled where
      // with the rule's own predicate to filter matched users (SC-11-06).
      const audienceId = (config as Record<string, unknown>).audienceId as
        | string
        | null
        | undefined;
      if (audienceId) {
        try {
          const audience = await this.prisma.audience.findUnique({ where: { id: audienceId } });
          if (audience) {
            const compiled = compilePredicate(audience.predicateJson);
            const audienceAnds = (compiled.where.AND as Prisma.TrackedUserWhereInput[]) ?? [];
            // Filter matched users against the audience's where clause via a COUNT query
            const audienceUserIds: string[] = [];
            for (const match of matches) {
              const inAudience = await this.prisma.trackedUser.count({
                where: {
                  id: match.trackedUserId,
                  projectId,
                  AND: audienceAnds,
                },
              });
              if (inAudience > 0) audienceUserIds.push(match.trackedUserId);
            }
            const audienceSize = audienceUserIds.length;
            this.logger.debug(
              { projectId, kind, audienceId, audienceSize },
              'audienceId filter applied',
            );
            matches = matches.filter((m) => audienceUserIds.includes(m.trackedUserId));
          }
        } catch (err) {
          this.logger.warn(
            { projectId, kind, audienceId, err },
            'audienceId composition failed — skipping audience filter',
          );
        }
      }

      for (const { trackedUserId } of matches) {
        // Skip users already claimed by a higher-priority rule in this tick.
        if (matchedUserIds.has(trackedUserId)) continue;

        // Load full TrackedUser for gate evaluation.
        const trackedUser = await this.prisma.trackedUser.findUnique({
          where: { id: trackedUserId },
          select: {
            id: true,
            email: true,
            lifecycleStage: true,
            traits: true,
            lastEventAt: true,
            manuallyDisabled: true,
            negativelyRepliedAt: true,
          },
        });

        if (!trackedUser) continue;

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

        // Apply do-not-send gate. Pass the rule kind so event-reaction
        // rules (welcome / payment_failed / etc.) bypass the recent-activity
        // gate — their trigger IS the recent event.
        const dnsResult = await doNotSendGate(snapshot, settingSnapshot, this.prisma, {
          triggerRuleKind: kind,
        });
        if (!dnsResult.pass) {
          this.logger.log(
            {
              projectId,
              trackedUserId,
              kind,
              reason: dnsResult.reason,
              ...(dnsResult.error ? { error: dnsResult.error } : {}),
            },
            'do-not-send gate blocked user',
          );
          continue;
        }

        // Apply frequency-preset gate.
        const freqResult = await frequencyPresetGate(
          { trackedUserId, frequencyPreset },
          this.prisma,
        );
        if (!freqResult.pass) {
          this.logger.log(
            { projectId, trackedUserId, kind, reason: freqResult.reason },
            'frequency-preset gate blocked user',
          );
          continue;
        }

        matchedUserIds.add(trackedUserId);
        survivors.push({
          trackedUserId,
          rule: kind,
          triggerRuleConfigId: config.id,
          ...(config.templateId != null ? { templateId: config.templateId } : {}),
        });
      }
    }

    this.logger.log({ projectId, survivors: survivors.length }, 'evaluateProject complete');
    return survivors;
  }
}
