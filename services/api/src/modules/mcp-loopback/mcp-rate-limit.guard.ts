/**
 * McpRateLimitGuard
 *
 * Applied AFTER McpKeyAuthGuard on loopback endpoints.
 * Enforces per-tool-per-minute and per-key-per-hour limits via McpRateLimitService.
 *
 * On rejection:
 *   - HTTP 429 with body { errors: [{ code, message, retryAfter, scope }] }
 *   - Retry-After header set to retryAfterSeconds
 *
 * PRECONDITION: McpKeyAuthGuard must run first and attach req.apiKey to the request.
 */

import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { ApiKey } from '@prisma/client';
import { McpRateLimitService } from './mcp-rate-limit.service.js';

@Injectable()
export class McpRateLimitGuard implements CanActivate {
  constructor(private readonly rateLimitService: McpRateLimitService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request & { apiKey?: ApiKey }>();
    const res = ctx.switchToHttp().getResponse<Response>();

    const apiKeyId = req.apiKey?.id;
    if (!apiKeyId) {
      throw new UnauthorizedException({
        errors: [
          {
            code: 'unauthorized',
            message: 'API key not resolved (McpKeyAuthGuard must run first).',
          },
        ],
      });
    }

    // Derive kind and toolName from the request
    const urlPath = req.path ?? req.url ?? '';
    const kind: 'tool' | 'resource' = urlPath.includes('/resources/') ? 'resource' : 'tool';

    // Extract toolName from URL params or the path segment
    const toolName =
      (req.params as Record<string, string | undefined>)['toolName'] ??
      urlPath.split('/').pop() ??
      'unknown';

    const result = await this.rateLimitService.checkAndConsume({ apiKeyId, toolName, kind });

    if (!result.allowed) {
      const retryAfter = result.retryAfterSeconds ?? 60;
      res.setHeader('Retry-After', String(retryAfter));
      throw new HttpException(
        {
          errors: [
            {
              code: 'rate_limit_exceeded',
              message: `MCP rate limit exceeded (scope: ${result.scope ?? 'unknown'}). Retry after ${retryAfter}s.`,
              retryAfter,
              scope: result.scope,
            },
          ],
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return true;
  }
}
