import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { RateLimitService, RATE_LIMIT_PER_MINUTE } from './rate-limit.service.js';

/**
 * Guards ingest endpoints by enforcing a per-project rate limit.
 *
 * PRECONDITION: ApiKeyGuard must run before this guard and must attach
 * `req.project` (with at minimum `{ id: string }`) to the request object.
 * If `req.project` is absent this guard throws UnauthorizedException.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(private readonly rateLimit: RateLimitService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request & { project?: { id: string } }>();
    const res = ctx.switchToHttp().getResponse<Response>();

    const projectId = req.project?.id;
    if (!projectId) {
      throw new UnauthorizedException({
        errors: [
          {
            code: 'unauthorized',
            message: 'Project not resolved (ApiKeyGuard must run first).',
          },
        ],
      });
    }

    const { allowed, remaining, resetAt } = await this.rateLimit.consume(projectId);

    res.setHeader('X-RateLimit-Limit', String(RATE_LIMIT_PER_MINUTE));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(resetAt));

    if (!allowed) {
      throw new HttpException(
        {
          errors: [
            {
              code: 'rate_limited',
              message: `Rate limit of ${RATE_LIMIT_PER_MINUTE} requests/minute exceeded.`,
            },
          ],
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return true;
  }
}
