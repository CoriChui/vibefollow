/**
 * CreateWebhookDto — body for POST /api/projects/:projectId/webhook-endpoints
 *
 * The service layer applies additional validation (https-only URL, supported
 * event types) so we keep the DTO surface deliberately broad: any HTTPS URL
 * and any string array. Reject specifics in the service where the canonical
 * SUPPORTED_EVENT_TYPES list lives — that way the supported set has one
 * source of truth.
 */

import { ArrayMaxSize, IsArray, IsOptional, IsString, IsUrl } from 'class-validator';

export class CreateWebhookDto {
  /**
   * Customer endpoint URL. Must be HTTPS — enforced in the service for the
   * specific protocol check; here we use class-validator's IsUrl with
   * `require_protocol` to catch syntactically broken URLs early.
   */
  @IsUrl({ require_protocol: true, require_tld: false, protocols: ['https'] })
  url!: string;

  /**
   * Subscribed event types. Empty or omitted means "subscribe to all".
   * Cap at SUPPORTED_EVENT_TYPES length — we never expect a meaningful larger
   * list and an overlong array is almost certainly malformed input.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  events?: string[];
}
