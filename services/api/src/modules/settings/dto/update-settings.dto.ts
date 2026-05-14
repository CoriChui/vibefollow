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

  @IsOptional()
  @MaxLength(2000)
  voiceInstructions?: string;

  /**
   * Local part of the outbound From: address. Lowercase a–z, digits, `.`, `_`, `-`.
   * Cannot start/end with a dot, cannot contain two dots in a row (RFC 5321 §4.1.2
   * forbids consecutive dots inside a local-part — Postmark / Gmail / most relays
   * 5xx-reject such addresses, silently breaking outbound mail). RFC 5321 limit is
   * 64 octets — we cap at 64.
   *
   * Regex matches one-or-more dot-separated "atoms"; each atom is one or more
   * alphanum / underscore / hyphen characters, so `..` between atoms can't occur.
   */
  @IsOptional()
  @MinLength(1)
  @MaxLength(64)
  @Matches(/^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/, {
    message:
      'fromLocalPart must be lowercase letters, digits, dots, underscores, or dashes; cannot start or end with a dot; cannot contain consecutive dots',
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
