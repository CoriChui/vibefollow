/**
 * DemoRateLimitGuard — per-IP rate limiting for public demo endpoints.
 *
 * Uses the existing RateLimitService (Redis-backed, keyed per minute).
 * Does NOT require a project — uses the client IP as the key.
 * Mirrors the 429 envelope shape from RateLimitGuard.
 */

import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service.js';

/** Per-IP rate limit for the public demo endpoints: 20 requests per minute. */
export const DEMO_RATE_LIMIT_PER_MINUTE = 20;

function resolveIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string') {
    const first = forwarded.split(',')[0].trim();
    if (first) return first;
  }
  return req.ip ?? 'unknown';
}

@Injectable()
export class DemoRateLimitGuard implements CanActivate {
  constructor(private readonly rateLimit: RateLimitService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request>();
    const ip = resolveIp(req);

    const { allowed } = await this.rateLimit.consume(`demo:ip:${ip}`, DEMO_RATE_LIMIT_PER_MINUTE);

    if (!allowed) {
      throw new HttpException(
        {
          errors: [
            {
              code: 'rate_limited',
              message: 'Too many requests. Please slow down.',
            },
          ],
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return true;
  }
}
