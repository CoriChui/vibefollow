import { createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '@ai-revenue-manager/shared';

// ---------------------------------------------------------------------------
// Error type
// ---------------------------------------------------------------------------

/**
 * Thrown by verify() when the token is malformed, tampered, or signed with
 * a different secret. Callers should map this to a 400/401 HTTP response.
 */
export class InvalidUnsubscribeTokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidUnsubscribeTokenError';
  }
}

// ---------------------------------------------------------------------------
// Claim shape
// ---------------------------------------------------------------------------

export interface UnsubscribeClaims {
  projectId: string;
  email: string;
  draftId?: string;
  /** Unix timestamp (ms) — set by the caller (e.g. SendOrchestrator). No expiry. */
  iat: number;
}

// ---------------------------------------------------------------------------
// Token format
//
// base64url(canonical-json(claims)) + "." + base64url(hmac-sha256(secret, canonical-json(claims)))
//
// Canonical JSON: keys sorted alphabetically, no whitespace. This prevents
// signature drift between sign() and verify() due to key ordering differences.
// ---------------------------------------------------------------------------

function toBase64Url(buf: Buffer): string {
  return buf.toString('base64url');
}

function fromBase64Url(s: string): Buffer {
  return Buffer.from(s, 'base64url');
}

/**
 * Serialize claims to canonical JSON: keys sorted, no whitespace.
 * This is the canonical representation used for both signing and verification.
 */
function canonicalJson(claims: UnsubscribeClaims): string {
  return JSON.stringify(claims, Object.keys(claims).sort() as (keyof UnsubscribeClaims)[]);
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

@Injectable()
export class UnsubscribeTokenService {
  private readonly secret: string;
  private readonly publicUrlBase: string;

  constructor(private readonly config: ConfigService<Env, true>) {
    const secret = this.config.get('UNSUBSCRIBE_HMAC_SECRET', { infer: true });

    // If a secret is provided and non-empty, it must be at least 32 chars.
    // An empty/absent var is allowed in development/test (optional in the schema);
    // sign() and verify() will throw at call time if the secret is missing.
    // In production the env-schema superRefine enforces presence of a valid value.
    if (secret && secret.length < 32) {
      throw new Error(
        'UnsubscribeTokenService: UNSUBSCRIBE_HMAC_SECRET must be at least 32 characters',
      );
    }

    this.secret = secret ?? '';
    this.publicUrlBase = this.config.get('UNSUBSCRIBE_PUBLIC_URL_BASE', { infer: true }) ?? '';
  }

  // ── sign ──────────────────────────────────────────────────────────────────

  /**
   * Signs the given claims and returns an opaque base64url token string.
   *
   * Format: <base64url(payload-json)>.<base64url(hmac-sha256-signature)>
   *
   * Throws if UNSUBSCRIBE_HMAC_SECRET was not configured (only happens in
   * development/test when the var is intentionally omitted).
   */
  sign(claims: UnsubscribeClaims): string {
    if (!this.secret) {
      throw new Error(
        'UnsubscribeTokenService: cannot sign — UNSUBSCRIBE_HMAC_SECRET is not configured',
      );
    }
    const json = canonicalJson(claims);
    const payloadBuf = Buffer.from(json, 'utf8');
    const sigBuf = this.hmac(payloadBuf);

    return `${toBase64Url(payloadBuf)}.${toBase64Url(sigBuf)}`;
  }

  // ── verify ────────────────────────────────────────────────────────────────

  /**
   * Verifies a token and returns the decoded claims.
   *
   * Throws InvalidUnsubscribeTokenError if:
   *  - the token is malformed (no dot separator, extra dots, empty)
   *  - the payload fails JSON.parse
   *  - the HMAC does not match (timing-safe comparison)
   *
   * Throws a plain Error if UNSUBSCRIBE_HMAC_SECRET is not configured.
   */
  verify(token: string): UnsubscribeClaims {
    if (!this.secret) {
      throw new Error(
        'UnsubscribeTokenService: cannot verify — UNSUBSCRIBE_HMAC_SECRET is not configured',
      );
    }
    if (!token || !token.includes('.')) {
      throw new InvalidUnsubscribeTokenError('Malformed token: missing separator');
    }

    const dotIndex = token.indexOf('.');
    const lastDotIndex = token.lastIndexOf('.');
    if (dotIndex !== lastDotIndex) {
      // More than one dot — not our format
      throw new InvalidUnsubscribeTokenError('Malformed token: unexpected format');
    }

    const payloadPart = token.slice(0, dotIndex);
    const sigPart = token.slice(dotIndex + 1);

    if (!payloadPart || !sigPart) {
      throw new InvalidUnsubscribeTokenError('Malformed token: empty payload or signature segment');
    }

    let payloadBuf: Buffer;
    let sigBuf: Buffer;
    try {
      payloadBuf = fromBase64Url(payloadPart);
      sigBuf = fromBase64Url(sigPart);
    } catch {
      throw new InvalidUnsubscribeTokenError('Malformed token: base64url decode failed');
    }

    // Recompute HMAC over the raw payload bytes
    const expectedSig = this.hmac(payloadBuf);

    // Length-check before timingSafeEqual (which requires equal-length buffers)
    if (sigBuf.length !== expectedSig.length) {
      throw new InvalidUnsubscribeTokenError('Invalid token: signature length mismatch');
    }

    if (!timingSafeEqual(sigBuf, expectedSig)) {
      throw new InvalidUnsubscribeTokenError('Invalid token: HMAC verification failed');
    }

    // Signature is valid — parse claims
    let claims: unknown;
    try {
      claims = JSON.parse(payloadBuf.toString('utf8'));
    } catch {
      throw new InvalidUnsubscribeTokenError('Invalid token: payload is not valid JSON');
    }

    return claims as UnsubscribeClaims;
  }

  // ── buildUnsubscribeUrl ───────────────────────────────────────────────────

  /**
   * Signs the claims and returns the full unsubscribe URL.
   *
   * Used by the SendOrchestrator (Task E) for:
   *  - List-Unsubscribe header (RFC 8058)
   *  - Footer unsubscribe link in the email body
   *
   * Format: ${UNSUBSCRIBE_PUBLIC_URL_BASE}/api/unsubscribe/<token>
   * (no trailing slash on base)
   */
  buildUnsubscribeUrl(claims: UnsubscribeClaims): string {
    const token = this.sign(claims);
    const base = this.publicUrlBase.replace(/\/$/, '');
    return `${base}/api/unsubscribe/${token}`;
  }

  // ── private helpers ───────────────────────────────────────────────────────

  private hmac(data: Buffer): Buffer {
    return createHmac('sha256', this.secret).update(data).digest();
  }
}
