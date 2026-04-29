import { IsString, Matches } from 'class-validator';

/**
 * DTO for POST /api/projects/:id/email-domain
 *
 * Validates that the `domain` field is a valid FQDN (no scheme, no path).
 * Regex: lowercase letters, digits, hyphens, and dots; at least one dot;
 * top-level label is 2–63 chars.
 */
export class CreateEmailDomainDto {
  @IsString()
  @Matches(/^(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/, {
    message: 'domain must be a valid fully-qualified domain name (e.g. acme.io)',
  })
  domain!: string;
}
