/**
 * Additional DTOs for brand-profile endpoints.
 * RecaptureDto is defined in recapture.dto.ts (task 1).
 */

// Re-export for convenience.
export { RecaptureDto } from './recapture.dto.js';

import { IsHexColor, IsIn, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

// ── Nested DTOs ───────────────────────────────────────────────────────────────

export class PaletteUpdateDto {
  @IsOptional()
  @IsHexColor()
  primary?: string;

  @IsOptional()
  @IsHexColor()
  secondary?: string;

  @IsOptional()
  @IsHexColor()
  accent?: string;

  @IsOptional()
  @IsHexColor()
  neutral?: string;
}

export class TypographyUpdateDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  display?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  body?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  mono?: string;
}

export class ImageHintsUpdateDto {
  @IsOptional()
  @IsIn(['photo', 'illustration', 'abstract'])
  hero?: 'photo' | 'illustration' | 'abstract';
}

export class VoiceTokensUpdateDto {
  @IsOptional()
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  tone?: string[];

  @IsOptional()
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  voiceSamples?: string[];
}

// ── Main PATCH DTO ─────────────────────────────────────────────────────────────

export class BrandProfileUpdateDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => PaletteUpdateDto)
  palette?: PaletteUpdateDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => TypographyUpdateDto)
  typography?: TypographyUpdateDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => VoiceTokensUpdateDto)
  voiceTokens?: VoiceTokensUpdateDto;

  @IsOptional()
  @IsIn(['minimal', 'branded_card', 'editorial', 'plain'])
  vibe?: 'minimal' | 'branded_card' | 'editorial' | 'plain';

  @IsOptional()
  @ValidateNested()
  @Type(() => ImageHintsUpdateDto)
  imageHints?: ImageHintsUpdateDto;
}
