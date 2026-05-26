import { IsOptional, IsString, MinLength, MaxLength } from 'class-validator';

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
}
