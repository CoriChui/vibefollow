import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import { FrequencyPreset } from '@prisma/client';

export class UpdateSettingsDto {
  @IsEnum(FrequencyPreset)
  @IsOptional()
  frequencyPreset?: FrequencyPreset;

  @IsInt()
  @Min(1)
  @Max(72)
  @Type(() => Number)
  @IsOptional()
  deadlineHours?: number;

  @IsInt()
  @Min(0)
  @Max(23)
  @Type(() => Number)
  @IsOptional()
  quietHoursStart?: number;

  @IsInt()
  @Min(0)
  @Max(23)
  @Type(() => Number)
  @IsOptional()
  quietHoursEnd?: number;

  @IsBoolean()
  @IsOptional()
  autoSendEnabled?: boolean;

  @IsEmail()
  @IsOptional()
  replyTo?: string;

  /**
   * Local part of the outbound From: address. Lowercase a–z, digits, `.`, `_`, `-`.
   * Cannot start or end with a dot. RFC 5321 limit is 64 octets — we cap at 64.
   */
  @IsOptional()
  @MinLength(1)
  @MaxLength(64)
  @Matches(/^[a-z0-9_-]([a-z0-9._-]*[a-z0-9_-])?$/, {
    message:
      'fromLocalPart must be lowercase, contain only letters, digits, dots, underscores, or dashes, and must not start or end with a dot',
  })
  fromLocalPart?: string;

  /**
   * Phase-2/3/4 cohort draft generation engine choice. See
   * docs/cohort-based-draft-generation.md for the per-strategy tradeoffs.
   */
  @IsOptional()
  @IsIn(['per_user_sonnet', 'per_user_haiku', 'cohort_only', 'cohort_with_opener'])
  draftGenerationStrategy?:
    | 'per_user_sonnet'
    | 'per_user_haiku'
    | 'cohort_only'
    | 'cohort_with_opener';
}
