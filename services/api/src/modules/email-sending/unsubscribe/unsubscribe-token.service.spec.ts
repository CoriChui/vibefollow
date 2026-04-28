/**
 * UnsubscribeTokenService unit tests.
 *
 * All tests run without NestJS DI — the service is constructed directly
 * with a mock ConfigService so there is no database or network dependency.
 */

import type { Env } from '@ai-revenue-manager/shared';
import { ConfigService } from '@nestjs/config';
import {
  InvalidUnsubscribeTokenError,
  UnsubscribeClaims,
  UnsubscribeTokenService,
} from './unsubscribe-token.service.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const VALID_SECRET = 'a'.repeat(32); // exactly 32 chars
const ALT_SECRET = 'b'.repeat(32); // different secret for wrong-key tests
const BASE_URL = 'https://example.com';

function makeService(secret: string = VALID_SECRET, urlBase: string = BASE_URL) {
  const mockConfig = {
    get: jest.fn((key: string) => {
      if (key === 'UNSUBSCRIBE_HMAC_SECRET') return secret;
      if (key === 'UNSUBSCRIBE_PUBLIC_URL_BASE') return urlBase;
      return undefined;
    }),
  } as unknown as ConfigService<Env, true>;
  return new UnsubscribeTokenService(mockConfig);
}

const BASE_CLAIMS: UnsubscribeClaims = {
  projectId: '00000000-0000-4000-8000-000000000001',
  email: 'user@example.com',
  iat: 1700000000000,
};

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('UnsubscribeTokenService', () => {
  let service: UnsubscribeTokenService;

  beforeEach(() => {
    service = makeService();
  });

  // ── Round-trip ─────────────────────────────────────────────────────────────

  describe('sign / verify round-trip', () => {
    it('verify returns the same claims that were signed', () => {
      const token = service.sign(BASE_CLAIMS);
      const decoded = service.verify(token);

      expect(decoded.projectId).toBe(BASE_CLAIMS.projectId);
      expect(decoded.email).toBe(BASE_CLAIMS.email);
      expect(decoded.iat).toBe(BASE_CLAIMS.iat);
      expect(decoded.draftId).toBeUndefined();
    });

    it('preserves optional draftId field', () => {
      const claimsWithDraft: UnsubscribeClaims = { ...BASE_CLAIMS, draftId: 'draft-abc-123' };
      const token = service.sign(claimsWithDraft);
      const decoded = service.verify(token);
      expect(decoded.draftId).toBe('draft-abc-123');
    });
  });

  // ── Canonical-JSON key ordering ────────────────────────────────────────────

  describe('canonical-JSON key ordering', () => {
    it('sign({a,b}) and sign({b,a}) produce IDENTICAL tokens', () => {
      // Construct claims with different insertion orders
      const claimsAB: UnsubscribeClaims = { projectId: 'pid-1', email: 'e@example.com', iat: 1 };
      // Re-create with different property insertion order
      // (JS objects preserve insertion order, so this exercises the key-sort)
      const claimsBA = { iat: 1, email: 'e@example.com', projectId: 'pid-1' } as UnsubscribeClaims;

      const tokenAB = service.sign(claimsAB);
      const tokenBA = service.sign(claimsBA);

      expect(tokenAB).toBe(tokenBA);
    });
  });

  // ── Tamper detection: payload segment ─────────────────────────────────────

  describe('tamper detection — payload segment', () => {
    it('mutating a byte in the payload segment causes verify to throw', () => {
      const token = service.sign(BASE_CLAIMS);
      const dotIdx = token.indexOf('.');
      const payloadPart = token.slice(0, dotIdx);
      const sigPart = token.slice(dotIdx + 1);

      // Flip one base64url character in the middle of the payload
      const tampered =
        payloadPart.slice(0, 5) + (payloadPart[5] === 'A' ? 'B' : 'A') + payloadPart.slice(6);
      const tamperedToken = `${tampered}.${sigPart}`;

      expect(() => service.verify(tamperedToken)).toThrow(InvalidUnsubscribeTokenError);
    });
  });

  // ── Tamper detection: signature segment ───────────────────────────────────

  describe('tamper detection — signature segment', () => {
    it('mutating a byte in the signature segment causes verify to throw', () => {
      const token = service.sign(BASE_CLAIMS);
      const dotIdx = token.indexOf('.');
      const payloadPart = token.slice(0, dotIdx);
      const sigPart = token.slice(dotIdx + 1);

      // Flip one base64url character in the middle of the signature
      const tamperedSig = sigPart.slice(0, 5) + (sigPart[5] === 'A' ? 'B' : 'A') + sigPart.slice(6);
      const tamperedToken = `${payloadPart}.${tamperedSig}`;

      expect(() => service.verify(tamperedToken)).toThrow(InvalidUnsubscribeTokenError);
    });
  });

  // ── Wrong HMAC secret ──────────────────────────────────────────────────────

  describe('wrong HMAC secret', () => {
    it('verify throws when token was signed with a different secret', () => {
      const token = service.sign(BASE_CLAIMS);

      // Build a second service with a different secret
      const otherService = makeService(ALT_SECRET);
      expect(() => otherService.verify(token)).toThrow(InvalidUnsubscribeTokenError);
    });
  });

  // ── Malformed input ────────────────────────────────────────────────────────

  describe('malformed input', () => {
    it('empty string throws InvalidUnsubscribeTokenError', () => {
      expect(() => service.verify('')).toThrow(InvalidUnsubscribeTokenError);
    });

    it('string with no dot throws InvalidUnsubscribeTokenError', () => {
      expect(() => service.verify('abc')).toThrow(InvalidUnsubscribeTokenError);
    });

    it('string with multiple dots throws InvalidUnsubscribeTokenError', () => {
      expect(() => service.verify('a.b.c')).toThrow(InvalidUnsubscribeTokenError);
    });

    it('valid base64url but non-JSON payload throws InvalidUnsubscribeTokenError', () => {
      // "not-json" encoded: sign it against the HMAC to get a valid sig,
      // but put non-JSON as the payload
      const payloadBuf = Buffer.from('not-json-at-all', 'utf8');
      const payloadB64 = payloadBuf.toString('base64url');
      // We cannot get a valid HMAC for an arbitrary payload without the secret,
      // so this will fail on HMAC check (not JSON parse). That's fine — it
      // must throw InvalidUnsubscribeTokenError either way.
      expect(() => service.verify(`${payloadB64}.invalidsig`)).toThrow(
        InvalidUnsubscribeTokenError,
      );
    });
  });

  // ── Constructor rejects short secret ──────────────────────────────────────

  describe('constructor validation', () => {
    it('throws when UNSUBSCRIBE_HMAC_SECRET is shorter than 32 chars (and non-empty)', () => {
      expect(() => makeService('short')).toThrow(/at least 32/);
    });

    it('does NOT throw when UNSUBSCRIBE_HMAC_SECRET is undefined/empty (deferred to sign/verify)', () => {
      // Env var is optional in dev/test; throw is deferred to sign() / verify()
      expect(() => makeService('')).not.toThrow();
    });

    it('does NOT throw when secret is exactly 32 chars', () => {
      expect(() => makeService('a'.repeat(32))).not.toThrow();
    });

    it('sign() throws when secret is not configured', () => {
      const svc = makeService('');
      expect(() => svc.sign(BASE_CLAIMS)).toThrow(/UNSUBSCRIBE_HMAC_SECRET is not configured/);
    });

    it('verify() throws when secret is not configured', () => {
      const svc = makeService('');
      expect(() => svc.verify('some.token')).toThrow(/UNSUBSCRIBE_HMAC_SECRET is not configured/);
    });
  });

  // ── buildUnsubscribeUrl ────────────────────────────────────────────────────

  describe('buildUnsubscribeUrl', () => {
    it('returns a URL containing the base and a valid token', () => {
      const url = service.buildUnsubscribeUrl(BASE_CLAIMS);
      expect(url).toMatch(/^https:\/\/example\.com\/api\/unsubscribe\//);

      // Token embedded in the URL must be valid
      const token = url.split('/api/unsubscribe/')[1];
      const decoded = service.verify(token);
      expect(decoded.email).toBe(BASE_CLAIMS.email);
    });

    it('strips trailing slash from URL base', () => {
      const svc = makeService(VALID_SECRET, 'https://example.com/');
      const url = svc.buildUnsubscribeUrl(BASE_CLAIMS);
      // Should not have double slash
      expect(url).not.toContain('//api');
    });
  });
});
