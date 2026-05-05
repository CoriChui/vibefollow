/**
 * TriggerRulesService
 *
 * Business logic for the REST trigger-rules endpoints (founder-direct, no AgentAction).
 *
 * Methods:
 *   list(projectId)           → TriggerRuleListItemDto[] sorted by priority ASC.
 *   patch(projectId, ruleId, dto) → updated TriggerRuleListItemDto.
 *   delete(projectId, ruleId) → void (custom_segment only).
 *   dryRun(projectId, ruleId) → DryRunResultDto.
 */

import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, TriggerRuleKind } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { DryRunCountService } from './dry-run-count.service.js';
import type { TriggerRuleListItemDto, CloneHistoryItemDto } from './dto/list-trigger-rules.dto.js';
import type { PatchTriggerRuleDto } from './dto/patch-trigger-rule.dto.js';
import type { DryRunResultDto } from './dto/dry-run-trigger-rule.dto.js';

const STANDARD_KINDS: TriggerRuleKind[] = [
  TriggerRuleKind.welcome,
  TriggerRuleKind.onboarding_stall,
  TriggerRuleKind.activation_nudge,
  TriggerRuleKind.conversion_push,
  TriggerRuleKind.trial_expiring,
  TriggerRuleKind.at_risk_winback,
  TriggerRuleKind.payment_failed,
  TriggerRuleKind.churned_reactivation,
];

function isStandardKind(kind: TriggerRuleKind): boolean {
  return STANDARD_KINDS.includes(kind);
}

function rowToDto(
  row: {
    id: string;
    kind: TriggerRuleKind;
    name: string;
    enabled: boolean;
    priority: number;
    predicateJson: unknown;
    audienceSize: number | null;
    lastDryRunAt: Date | null;
    lastDryRunCount: number | null;
    templateId: string | null;
    cloneOfRuleId: string | null;
    createdAt: Date;
    updatedAt: Date;
  },
  cloneHistory: CloneHistoryItemDto[],
): TriggerRuleListItemDto {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    enabled: row.enabled,
    priority: row.priority,
    predicateJson:
      row.predicateJson !== null && typeof row.predicateJson === 'object'
        ? (row.predicateJson as Record<string, unknown>)
        : {},
    audienceSize: row.audienceSize,
    lastDryRunAt: row.lastDryRunAt ? row.lastDryRunAt.toISOString() : null,
    lastDryRunCount: row.lastDryRunCount,
    templateId: row.templateId,
    cloneOfRuleId: row.cloneOfRuleId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    cloneHistory,
  };
}

@Injectable()
export class TriggerRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dryRunCount: DryRunCountService,
  ) {}

  /**
   * List all TriggerRuleConfig rows for a project, sorted by priority ASC.
   * Includes cloneHistory: rules whose cloneOfRuleId === this row's id.
   */
  async list(projectId: string): Promise<TriggerRuleListItemDto[]> {
    const rows = await this.prisma.triggerRuleConfig.findMany({
      where: { projectId },
      orderBy: { priority: 'asc' },
    });

    // Build clone history map: parentId → child rows
    const cloneMap = new Map<string, CloneHistoryItemDto[]>();
    for (const row of rows) {
      if (row.cloneOfRuleId) {
        const existing = cloneMap.get(row.cloneOfRuleId) ?? [];
        existing.push({
          id: row.id,
          name: row.name,
          kind: row.kind,
          enabled: row.enabled,
          priority: row.priority,
          createdAt: row.createdAt.toISOString(),
        });
        cloneMap.set(row.cloneOfRuleId, existing);
      }
    }

    return rows.map((row) => rowToDto(row, cloneMap.get(row.id) ?? []));
  }

  /**
   * Patch a TriggerRuleConfig.
   *
   * Guards:
   *   - predicateJson update refused for standard kinds.
   *   - Only enabled, priority, name, templateId accepted for standard kinds.
   */
  async patch(
    projectId: string,
    ruleId: string,
    dto: PatchTriggerRuleDto,
  ): Promise<TriggerRuleListItemDto> {
    const rule = await this.findOwned(projectId, ruleId);

    if (dto.predicateJson !== undefined && isStandardKind(rule.kind)) {
      throw new BadRequestException({
        code: 'standard_rule_predicate_immutable',
        message: 'Predicate cannot be changed on standard trigger rules.',
      });
    }

    const updateData: Prisma.TriggerRuleConfigUpdateInput = {
      ...(dto.enabled !== undefined && { enabled: dto.enabled }),
      ...(dto.priority !== undefined && { priority: dto.priority }),
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.predicateJson !== undefined && {
        predicateJson: dto.predicateJson as Prisma.InputJsonValue,
      }),
      ...(dto.templateId !== undefined && {
        template:
          dto.templateId === null ? { disconnect: true } : { connect: { id: dto.templateId } },
      }),
    };

    const updated = await this.prisma.triggerRuleConfig.update({
      where: { id: ruleId },
      data: updateData,
    });

    // Fetch cloneHistory for the updated row
    const clones = await this.prisma.triggerRuleConfig.findMany({
      where: { cloneOfRuleId: ruleId },
      orderBy: { createdAt: 'asc' },
    });
    const cloneHistory: CloneHistoryItemDto[] = clones.map((c) => ({
      id: c.id,
      name: c.name,
      kind: c.kind,
      enabled: c.enabled,
      priority: c.priority,
      createdAt: c.createdAt.toISOString(),
    }));

    return rowToDto(updated, cloneHistory);
  }

  /**
   * Delete a TriggerRuleConfig.
   * Only custom_segment rules may be deleted. Standard rules are refused.
   */
  async delete(projectId: string, ruleId: string): Promise<void> {
    const rule = await this.findOwned(projectId, ruleId);

    if (isStandardKind(rule.kind)) {
      throw new BadRequestException({
        code: 'standard_rule_not_deletable',
        message: 'Standard trigger rules cannot be deleted.',
      });
    }

    await this.prisma.triggerRuleConfig.delete({ where: { id: ruleId } });
  }

  /**
   * Run a dry-run count for a rule's predicate.
   * Updates lastDryRunAt and lastDryRunCount on the row.
   */
  async dryRun(projectId: string, ruleId: string): Promise<DryRunResultDto> {
    const rule = await this.findOwned(projectId, ruleId);

    const result = await this.dryRunCount.dryRunCount(projectId, rule.predicateJson);

    await this.prisma.triggerRuleConfig.update({
      where: { id: ruleId },
      data: {
        lastDryRunAt: new Date(),
        lastDryRunCount: result.audienceSize,
      },
    });

    return result;
  }

  // ── Private helpers ──────────────────────────────────────────────────────────

  private async findOwned(
    projectId: string,
    ruleId: string,
  ): Promise<{
    id: string;
    kind: TriggerRuleKind;
    predicateJson: unknown;
  }> {
    const rule = await this.prisma.triggerRuleConfig.findFirst({
      where: { id: ruleId, projectId },
    });

    if (!rule) {
      throw new NotFoundException({
        code: 'trigger_rule_not_found',
        message: `TriggerRuleConfig not found: ${ruleId}`,
      });
    }

    return rule;
  }
}
