/**
 * UpdateWebhookDto — body for PATCH /api/projects/:projectId/webhook-endpoints/:id
 *
 * All fields are optional; only the ones present in the body are written. The
 * service layer enforces the protocol + event-type rules.
 */

import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, IsUrl } from 'class-validator';

const STATUS_VALUES = ['active', 'disabled'] as const;
export type WebhookEndpointStatusInput = (typeof STATUS_VALUES)[number];

export class UpdateWebhookDto {
  @IsOptional()
  @IsUrl({ require_protocol: true, require_tld: false, protocols: ['https'] })
  url?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  events?: string[];

  @IsOptional()
  @IsIn(STATUS_VALUES)
  status?: WebhookEndpointStatusInput;
}
