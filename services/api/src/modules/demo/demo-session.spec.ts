import { createHmac } from 'node:crypto';
import { signDemoSession, verifyDemoSession } from './demo-session.js';

const SECRET = 'a'.repeat(32);
const MAX_AGE_MS = 60 * 60 * 1000; // 1 hour

describe('demo-session', () => {
  describe('signDemoSession / verifyDemoSession', () => {
    it('round-trips correctly', () => {
      const token = signDemoSession('lead-123', SECRET);
      const result = verifyDemoSession(token, SECRET, MAX_AGE_MS);
      expect(result).toEqual({ leadId: 'lead-123' });
    });

    it('returns null for a tampered payload', () => {
      const token = signDemoSession('lead-123', SECRET);
      const dotIndex = token.lastIndexOf('.');
      const payload = token.slice(0, dotIndex);
      const sig = token.slice(dotIndex + 1);
      // Flip a byte in the payload by appending an extra char.
      const tampered = `${payload}x.${sig}`;
      expect(verifyDemoSession(tampered, SECRET, MAX_AGE_MS)).toBeNull();
    });

    it('returns null for a tampered signature', () => {
      const token = signDemoSession('lead-123', SECRET);
      const dotIndex = token.lastIndexOf('.');
      const payload = token.slice(0, dotIndex);
      const sig = token.slice(dotIndex + 1);
      const tamperedSig = sig.slice(0, -1) + (sig.endsWith('a') ? 'b' : 'a');
      expect(verifyDemoSession(`${payload}.${tamperedSig}`, SECRET, MAX_AGE_MS)).toBeNull();
    });

    it('returns null when the token is expired', () => {
      const token = signDemoSession('lead-456', SECRET);
      // maxAgeMs of -1 means any age (including 0 ms elapsed) is already expired.
      expect(verifyDemoSession(token, SECRET, -1)).toBeNull();
    });

    it('returns null for the wrong secret', () => {
      const token = signDemoSession('lead-789', SECRET);
      expect(verifyDemoSession(token, 'b'.repeat(32), MAX_AGE_MS)).toBeNull();
    });

    it('returns null for an empty token', () => {
      expect(verifyDemoSession('', SECRET, MAX_AGE_MS)).toBeNull();
    });

    it('returns null for a token with no separator dot', () => {
      expect(verifyDemoSession('nodothere', SECRET, MAX_AGE_MS)).toBeNull();
    });

    it('returns null for a token whose payload is not valid JSON', () => {
      // Craft a token with garbage payload + a correct HMAC over that payload.
      const garbage = Buffer.from('!!!not-json').toString('base64');
      const sig = createHmac('sha256', SECRET).update(garbage).digest('base64');
      expect(verifyDemoSession(`${garbage}.${sig}`, SECRET, MAX_AGE_MS)).toBeNull();
    });
  });
});
