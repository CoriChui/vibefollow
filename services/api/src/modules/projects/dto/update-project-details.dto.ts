import { IsOptional, IsString, Matches, MinLength, MaxLength } from 'class-validator';

/**
 * Founder-editable project details — name + timezone. Separate from
 * `UpdateProjectStatusDto` because (a) status is the pause kill-switch
 * with its own audit semantics and (b) name/timezone don't need the
 * same pre-deploy review that an active→paused flip does.
 *
 * Both fields are optional so the same endpoint can patch one without
 * forcing the founder to round-trip both. At least one MUST be present
 * — enforced server-side rather than via class-validator (the empty-
 * object case is a 400 from the service, not from the pipe).
 */
export class UpdateProjectDetailsDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  timezone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  homepageUrl?: string;

  /**
   * Display name for the project's AI revenue manager. Surfaces in the
   * chat dock placeholder, email signature, and LLM system prompt. The
   * regex matches the DB CHECK constraint exactly — letters / digits /
   * spaces / hyphens, must start with a letter or digit, 1-32 chars.
   * Founders can rename via Settings → Sending; the column has a NOT
   * NULL default of 'Reese' so this field is optional on PATCH.
   */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9 -]{0,31}$/, {
    message:
      'assistantName must start with a letter or digit and contain only letters, digits, spaces, or hyphens (1-32 chars)',
  })
  assistantName?: string;
}
