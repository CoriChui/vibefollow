/**
 * CreateSequenceDto — payload for POST /api/projects/:projectId/sequences
 */

import {
  IsArray,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CreateSequenceStepDto {
  @IsOptional()
  @IsUUID()
  templateId?: string;

  @IsNumber()
  @Min(0)
  delayHours!: number;

  @IsOptional()
  @IsString()
  variantKey?: string;
}

export class CreateSequenceDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsOptional()
  @IsUUID()
  audienceId?: string;

  /**
   * Optional trigger-rule attachment. When set, survivors of the matching
   * `TriggerRuleConfig` are auto-enrolled into this sequence by the
   * trigger-rules processor instead of receiving a single-shot draft.
   * One sequence per rule (BR-3 — enforced in service).
   */
  @IsOptional()
  @IsUUID()
  triggerRuleConfigId?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateSequenceStepDto)
  steps!: CreateSequenceStepDto[];
}
