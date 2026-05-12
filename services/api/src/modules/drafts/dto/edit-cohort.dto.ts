import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/**
 * EditCohortDto — at least one of the three templates must be supplied.
 * The validator enforces presence at the service level (BadRequestException
 * with code `no_fields_to_edit`) rather than via a custom decorator here,
 * since "≥1 of N optional fields" doesn't compose cleanly out of
 * class-validator primitives.
 */
export class EditCohortDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(998) // RFC 5322 subject header soft cap
  subjectTemplate?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(50_000)
  bodyTextTemplate?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100_000)
  bodyHtmlTemplate?: string;
}
