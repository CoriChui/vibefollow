// Base class — every SDK-thrown error extends this. Customers can catch
// `VibeFollowError` to handle every SDK error uniformly, or narrow to a
// subclass for specific recovery logic.
export class VibeFollowError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'VibeFollowError';
  }
}

/** 401 / 403 — API key missing, invalid, or revoked. Not retryable. */
export class AuthError extends VibeFollowError {
  constructor(message: string, status: number, code?: string) {
    super(message, status, code);
    this.name = 'AuthError';
  }
}

/** 422 — request body failed validation. Surfaces the failed field when available. */
export class ValidationError extends VibeFollowError {
  constructor(
    message: string,
    public readonly field?: string,
    code?: string,
  ) {
    super(message, 422, code);
    this.name = 'ValidationError';
  }
}

/** 429 — rate limited. `retryAfterMs` is parsed from the `Retry-After` header. */
export class RateLimitError extends VibeFollowError {
  constructor(
    message: string,
    public readonly retryAfterMs: number,
  ) {
    super(message, 429, 'rate_limited');
    this.name = 'RateLimitError';
  }
}

/** 5xx — server problem. Retryable by definition; surfaced when retries are exhausted. */
export class ServerError extends VibeFollowError {
  constructor(message: string, status: number) {
    super(message, status);
    this.name = 'ServerError';
  }
}

/** Network / fetch rejection / timeout. `status = 0`. */
export class NetworkError extends VibeFollowError {
  constructor(
    message: string,
    public readonly cause?: unknown,
  ) {
    super(message, 0);
    this.name = 'NetworkError';
  }
}

/** Webhook HMAC verification failed or timestamp outside tolerance. */
export class WebhookSignatureError extends VibeFollowError {
  constructor(message: string) {
    super(message, 0, 'webhook_signature_invalid');
    this.name = 'WebhookSignatureError';
  }
}
