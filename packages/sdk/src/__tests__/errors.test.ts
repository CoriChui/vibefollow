import { describe, it, expect } from 'vitest';
import {
  AuthError,
  NetworkError,
  RateLimitError,
  ServerError,
  ValidationError,
  VibeFollowError,
  WebhookSignatureError,
} from '../errors.js';

describe('error class hierarchy', () => {
  it('every subclass instanceof VibeFollowError and Error', () => {
    const cases: VibeFollowError[] = [
      new AuthError('nope', 401, 'unauthenticated'),
      new ValidationError('bad', 'email', 'invalid'),
      new RateLimitError('slow down', 2000),
      new ServerError('boom', 503),
      new NetworkError('offline'),
      new WebhookSignatureError('sig bad'),
    ];
    for (const err of cases) {
      expect(err).toBeInstanceOf(VibeFollowError);
      expect(err).toBeInstanceOf(Error);
    }
  });

  it('AuthError exposes status and code', () => {
    const err = new AuthError('token revoked', 403, 'forbidden');
    expect(err.status).toBe(403);
    expect(err.code).toBe('forbidden');
    expect(err.name).toBe('AuthError');
  });

  it('ValidationError exposes field and pins status to 422', () => {
    const err = new ValidationError('required', 'email', 'missing');
    expect(err.status).toBe(422);
    expect(err.field).toBe('email');
    expect(err.code).toBe('missing');
    expect(err.name).toBe('ValidationError');
  });

  it('RateLimitError exposes retryAfterMs and pins status to 429', () => {
    const err = new RateLimitError('slow down', 5000);
    expect(err.status).toBe(429);
    expect(err.retryAfterMs).toBe(5000);
    expect(err.code).toBe('rate_limited');
    expect(err.name).toBe('RateLimitError');
  });

  it('ServerError carries the original status', () => {
    const err = new ServerError('upstream timeout', 504);
    expect(err.status).toBe(504);
    expect(err.name).toBe('ServerError');
  });

  it('NetworkError has status=0 and carries cause', () => {
    const cause = new Error('ECONNREFUSED');
    const err = new NetworkError('connection refused', cause);
    expect(err.status).toBe(0);
    expect(err.cause).toBe(cause);
    expect(err.name).toBe('NetworkError');
  });

  it('WebhookSignatureError has webhook_signature_invalid code', () => {
    const err = new WebhookSignatureError('mismatch');
    expect(err.code).toBe('webhook_signature_invalid');
    expect(err.status).toBe(0);
    expect(err.name).toBe('WebhookSignatureError');
  });

  it('narrowing via instanceof works for typed recovery', () => {
    const errs: VibeFollowError[] = [new RateLimitError('limit', 1000), new AuthError('auth', 401)];
    const rate = errs.find((e): e is RateLimitError => e instanceof RateLimitError);
    expect(rate?.retryAfterMs).toBe(1000);
  });
});
