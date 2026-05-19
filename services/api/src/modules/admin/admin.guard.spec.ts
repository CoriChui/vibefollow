import type { ConfigService } from '@nestjs/config';
import type { Env } from '@ai-revenue-manager/shared';
import { ForbiddenException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { AdminGuard } from './admin.guard.js';

function makeCtx(user: { email?: string } | null): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as unknown as ExecutionContext;
}

function makeConfig(adminEmails: string | undefined): ConfigService<Env, true> {
  return {
    get: (key: string) => (key === 'ADMIN_EMAILS' ? adminEmails : undefined),
  } as unknown as ConfigService<Env, true>;
}

describe('AdminGuard', () => {
  it('allows founder whose email is in ADMIN_EMAILS', () => {
    const guard = new AdminGuard(makeConfig('admin@example.com'));
    expect(guard.canActivate(makeCtx({ email: 'admin@example.com' }))).toBe(true);
  });

  it('is case-insensitive on email match', () => {
    const guard = new AdminGuard(makeConfig('Admin@Example.COM'));
    expect(guard.canActivate(makeCtx({ email: 'admin@example.com' }))).toBe(true);
    expect(guard.canActivate(makeCtx({ email: 'ADMIN@example.com' }))).toBe(true);
  });

  it('handles comma-separated list with whitespace', () => {
    const guard = new AdminGuard(makeConfig(' a@x.com , b@x.com,c@x.com '));
    expect(guard.canActivate(makeCtx({ email: 'a@x.com' }))).toBe(true);
    expect(guard.canActivate(makeCtx({ email: 'b@x.com' }))).toBe(true);
    expect(guard.canActivate(makeCtx({ email: 'c@x.com' }))).toBe(true);
  });

  it('denies founder not in list with 403', () => {
    const guard = new AdminGuard(makeConfig('admin@example.com'));
    expect(() => guard.canActivate(makeCtx({ email: 'other@example.com' }))).toThrow(
      ForbiddenException,
    );
  });

  it('denies when ADMIN_EMAILS is empty / missing', () => {
    expect(() =>
      new AdminGuard(makeConfig('')).canActivate(makeCtx({ email: 'admin@example.com' })),
    ).toThrow(ForbiddenException);
    expect(() =>
      new AdminGuard(makeConfig(undefined)).canActivate(makeCtx({ email: 'admin@example.com' })),
    ).toThrow(ForbiddenException);
  });

  it('denies when req.user has no email', () => {
    const guard = new AdminGuard(makeConfig('admin@example.com'));
    expect(() => guard.canActivate(makeCtx({}))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(makeCtx(null))).toThrow(ForbiddenException);
  });

  it('throws ForbiddenException with admin_required error code', () => {
    const guard = new AdminGuard(makeConfig(''));
    try {
      guard.canActivate(makeCtx({ email: 'x@y.com' }));
      fail('expected throw');
    } catch (err) {
      expect(err).toBeInstanceOf(ForbiddenException);
      const body = (err as ForbiddenException).getResponse() as {
        errors: Array<{ code: string }>;
      };
      expect(body.errors[0].code).toBe('admin_required');
    }
  });
});
