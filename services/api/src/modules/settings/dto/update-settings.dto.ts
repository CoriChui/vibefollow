import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { FrequencyPreset } from '@prisma/client';

/**
 * Per-platform social profile URLs rendered in the email footer. Each
 * field is optional; absent / blank values drop that platform from the
 * rendered row. Mirrors `BrandSocials` in render-brand-footer.ts.
 */
export class BrandSocialsDto {
  @IsOptional()
  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  @MaxLength(2048)
  facebook?: string;

  @IsOptional()
  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  @MaxLength(2048)
  instagram?: string;

  @IsOptional()
  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  @MaxLength(2048)
  x?: string;

  @IsOptional()
  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  @MaxLength(2048)
  linkedin?: string;

  @IsOptional()
  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  @MaxLength(2048)
  youtube?: string;

  @IsOptional()
  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  @MaxLength(2048)
  tiktok?: string;
}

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

  // ── Email footer (added 2026-05-28; see docs/email-footer-2026-05-27.md) ──

  /** Brand logo URL — absolute http(s). Null/empty clears the field. */
  @IsOptional()
  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  @MaxLength(2048)
  brandLogoUrl?: string | null;

  /** Tagline rendered under the logo. Max 80 chars per schema CHECK constraint. */
  @IsOptional()
  @MaxLength(80)
  brandTagline?: string | null;

  /** Per-platform social profile URLs. See BrandSocialsDto. */
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => BrandSocialsDto)
  brandSocials?: BrandSocialsDto | null;

  /**
   * CAN-SPAM mailing address. Required for autopilot — drafts defer at the
   * send orchestrator gate when this is blank (see docs/email-footer
   * spec § Compliance). Max 200 chars per schema CHECK constraint.
   */
  @IsOptional()
  @MaxLength(200)
  mailingAddress?: string | null;

  /**
   * Per-project email language as a lenient BCP-47 code (e.g. `en`, `ru`,
   * `es`, `pt-br`). Every email (subject, preheader, greeting, body) is
   * written in this language. Null/empty clears it, falling back to the
   * universal `en` default. Kept deliberately lenient (lowercase 2-letter
   * primary + optional region subtag) — we never enumerate a closed set so
   * new languages don't require a DTO change.
   */
  @IsOptional()
  @MaxLength(16)
  @Matches(/^([a-z]{2}(-[a-z]{2})?)?$/i, {
    message: 'language must be a BCP-47 code like "en", "ru", or "pt-br"',
  })
  language?: string | null;
}
