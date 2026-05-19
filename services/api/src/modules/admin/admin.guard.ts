/**
 * AdminGuard — gates /admin/* routes to founders whose email matches the
 * comma-separated ADMIN_EMAILS env var. Email match is case-insensitive
 * and trimmed; missing/empty env var means no admins (deny all).
 *
 * Sits on top of the JWT auth guard — relies on `req.user` already being
 * populated by the global JwtAuthGuard.
 */

import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '@ai-revenue-manager/shared';
import type { Request } from 'express';
import type { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';

@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly config: ConfigService<Env, true>) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request & { user?: FounderWithoutPassword }>();
    const founder = req.user;
    if (!founder?.email) {
      throw new ForbiddenException({
        errors: [{ code: 'admin_required', message: 'Admin access required.' }],
      });
    }

    const raw = this.config.get('ADMIN_EMAILS', { infer: true }) ?? '';
    const admins = raw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (admins.length === 0 || !admins.includes(founder.email.toLowerCase())) {
      throw new ForbiddenException({
        errors: [{ code: 'admin_required', message: 'Admin access required.' }],
      });
    }
    return true;
  }
}
