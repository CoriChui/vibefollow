/**
 * ListDeliveriesQueryDto — query params for
 * GET /api/projects/:projectId/webhook-endpoints/:id/deliveries
 *
 * `limit` defaults to 50 (capped at 100) and `before` is an optional ISO 8601
 * cursor — pass the last row's `createdAt` to fetch the next page. Date
 * parsing is delegated to the service via Luxon (per project convention).
 */

import { Type } from 'class-transformer';
import { IsInt, IsISO8601, IsOptional, Max, Min } from 'class-validator';

export class ListDeliveriesQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 50;

  @IsOptional()
  @IsISO8601()
  before?: string;
}
