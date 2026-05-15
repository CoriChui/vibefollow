import { SDK_VERSION } from './version.js';
import {
  AuthError,
  NetworkError,
  RateLimitError,
  ServerError,
  ValidationError,
  VibeFollowError,
} from './errors.js';
import type { VibeFollowOptions } from './types.js';

export interface RequestOptions {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  /** Custom idempotency key. If absent, a per-request UUID is auto-generated. */
  idempotencyKey?: string;
}

export type ResolvedClientOptions = Required<
  Pick<VibeFollowOptions, 'apiKey' | 'baseUrl' | 'timeoutMs' | 'maxRetries' | 'fetchImpl'>
>;

interface ErrorEnvelope {
  errors?: Array<{ code: string; message: string; field?: string }>;
}

/**
 * Internal HTTP client. Handles auth, telemetry headers, idempotency,
 * timeouts via `AbortController`, retries with exponential backoff +
 * jitter, and typed error mapping. Not part of the public surface — the
 * `VibeFollow` class wires this up internally and only exposes resource
 * APIs.
 */
export class HttpClient {
  constructor(private readonly opts: ResolvedClientOptions) {}

  async request<T>(req: RequestOptions): Promise<T> {
    let lastErr: unknown;
    for (let attempt = 0; attempt <= this.opts.maxRetries; attempt++) {
      try {
        const res = await this.singleAttempt(req);
        if (res.ok) {
          // 202 Accepted bodies may be empty — guard against JSON parse.
          const text = await res.text();
          if (!text) return undefined as T;
          try {
            return JSON.parse(text) as T;
          } catch {
            return undefined as T;
          }
        }
        const err = await this.mapErrorResponse(res);
        if (!this.isRetryable(err) || attempt === this.opts.maxRetries) {
          throw err;
        }
        lastErr = err;
      } catch (err) {
        if (!this.isRetryable(err) || attempt === this.opts.maxRetries) {
          throw err;
        }
        lastErr = err;
      }
      await this.backoff(attempt, lastErr);
    }
    // Unreachable, but TS needs it. `lastErr` is one of the typed errors
    // we caught above; fall back to a NetworkError if (somehow) we exited
    // the loop without setting it.
    if (lastErr instanceof Error) throw lastErr;
    throw new NetworkError('Retry loop exited unexpectedly');
  }

  private async singleAttempt(req: RequestOptions): Promise<Response> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.opts.timeoutMs);
    try {
      return await this.opts.fetchImpl(`${this.opts.baseUrl}${req.path}`, {
        method: req.method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.opts.apiKey}`,
          'User-Agent': `vibefollow-sdk/${SDK_VERSION}`,
          'Idempotency-Key': req.idempotencyKey ?? crypto.randomUUID(),
        },
        body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
        signal: ctrl.signal,
      });
    } catch (err) {
      // fetch rejections (DNS failure, abort, generic network) → NetworkError.
      throw new NetworkError(err instanceof Error ? err.message : String(err), err);
    } finally {
      clearTimeout(timer);
    }
  }

  private async mapErrorResponse(res: Response): Promise<VibeFollowError> {
    let envelope: ErrorEnvelope = {};
    try {
      envelope = (await res.json()) as ErrorEnvelope;
    } catch {
      // Non-JSON body — fall through to a generic HTTP-status message.
    }
    const first = envelope.errors?.[0];
    const msg = first?.message ?? `HTTP ${res.status}`;
    const code = first?.code;
    if (res.status === 401 || res.status === 403) {
      return new AuthError(msg, res.status, code);
    }
    if (res.status === 422) {
      return new ValidationError(msg, first?.field, code);
    }
    if (res.status === 429) {
      const retryAfterSec = Number(res.headers.get('retry-after')) || 1;
      return new RateLimitError(msg, retryAfterSec * 1000);
    }
    if (res.status >= 500) {
      return new ServerError(msg, res.status);
    }
    return new VibeFollowError(msg, res.status, code);
  }

  private isRetryable(err: unknown): boolean {
    return (
      err instanceof NetworkError || err instanceof ServerError || err instanceof RateLimitError
    );
  }

  private async backoff(attempt: number, err: unknown): Promise<void> {
    const baseMs =
      err instanceof RateLimitError ? err.retryAfterMs : Math.min(2 ** attempt * 200, 30_000);
    const jitter = Math.random() * 200;
    await new Promise((resolve) => setTimeout(resolve, baseMs + jitter));
  }
}
