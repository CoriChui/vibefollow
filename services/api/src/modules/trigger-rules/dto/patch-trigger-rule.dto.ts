/**
 * PatchTriggerRuleDto
 *
 * Body accepted by PATCH /api/projects/:projectId/trigger-rules/:ruleId.
 *
 * Standard rules:
 *   - enabled, priority, name — always writable.
 *   - predicateJson — refused (standard_rule_predicate_immutable).
 *   - templateId — writable (binds a custom template).
 *
 * Custom rules (kind = custom_segment):
 *   - All fields writable including predicateJson.
 */

import {
  IsBoolean,
  IsInt,
  IsObject,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export class PatchTriggerRuleDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsInt()
  @IsPositive()
  priority?: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsObject()
  predicateJson?: Record<string, unknown>;

  @IsOptional()
  @IsUUID()
  templateId?: string | null;
}
