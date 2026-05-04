import { IsOptional, IsUrl } from 'class-validator';

/**
 * Body DTO for POST /api/projects/:id/brand-profile/recapture.
 * url is optional — defaults to the project's stored landing URL when absent.
 */
export class RecaptureDto {
  @IsOptional()
  @IsUrl({ require_tld: true, require_protocol: true })
  url?: string;
}
