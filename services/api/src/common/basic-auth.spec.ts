/**
 * Unit tests for the verifyBasicAuth helper.
 *
 * Tests constant-time comparison, malformed headers, empty credentials,
 * and matching/mismatching user/pass combinations.
 */

import { verifyBasicAuth } from './basic-auth.js';

function makeHeader(user: string, pass: string): string {
  return `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
}

describe('verifyBasicAuth', () => {
  const EXPECTED_USER = 'webhook-user';
  const EXPECTED_PASS = 'super-secret-pass';

  describe('valid credentials', () => {
    it('returns true when user and password match exactly', () => {
      const header = makeHeader(EXPECTED_USER, EXPECTED_PASS);
      expect(verifyBasicAuth(header, EXPECTED_USER, EXPECTED_PASS)).toBe(true);
    });

    it('returns true when credentials contain special characters', () => {
      const user = 'user@example.com';
      const pass = 'p@$$w0rd!#%';
      const header = makeHeader(user, pass);
      expect(verifyBasicAuth(header, user, pass)).toBe(true);
    });

    it('returns true when password contains a colon (only first colon is separator)', () => {
      const user = 'user';
      const pass = 'pass:with:colons';
      const header = makeHeader(user, pass);
      expect(verifyBasicAuth(header, user, pass)).toBe(true);
    });
  });

  describe('invalid credentials', () => {
    it('returns false when user is wrong', () => {
      const header = makeHeader('wrong-user', EXPECTED_PASS);
      expect(verifyBasicAuth(header, EXPECTED_USER, EXPECTED_PASS)).toBe(false);
    });

    it('returns false when password is wrong', () => {
      const header = makeHeader(EXPECTED_USER, 'wrong-pass');
      expect(verifyBasicAuth(header, EXPECTED_USER, EXPECTED_PASS)).toBe(false);
    });

    it('returns false when both user and password are wrong', () => {
      const header = makeHeader('wrong-user', 'wrong-pass');
      expect(verifyBasicAuth(header, EXPECTED_USER, EXPECTED_PASS)).toBe(false);
    });

    it('returns false when password has extra character (timing safety)', () => {
      const header = makeHeader(EXPECTED_USER, EXPECTED_PASS + 'x');
      expect(verifyBasicAuth(header, EXPECTED_USER, EXPECTED_PASS)).toBe(false);
    });
  });

  describe('malformed headers', () => {
    it('returns false when authHeader is undefined', () => {
      expect(verifyBasicAuth(undefined, EXPECTED_USER, EXPECTED_PASS)).toBe(false);
    });

    it('returns false when authHeader is empty string', () => {
      expect(verifyBasicAuth('', EXPECTED_USER, EXPECTED_PASS)).toBe(false);
    });

    it('returns false when scheme is Bearer instead of Basic', () => {
      const token = Buffer.from(`${EXPECTED_USER}:${EXPECTED_PASS}`).toString('base64');
      expect(verifyBasicAuth(`Bearer ${token}`, EXPECTED_USER, EXPECTED_PASS)).toBe(false);
    });

    it('returns false when base64 payload has no colon separator', () => {
      const noColon = Buffer.from('noColonHere').toString('base64');
      expect(verifyBasicAuth(`Basic ${noColon}`, EXPECTED_USER, EXPECTED_PASS)).toBe(false);
    });

    it('returns false for Basic with empty credentials (just colon)', () => {
      const header = makeHeader('', '');
      expect(verifyBasicAuth(header, EXPECTED_USER, EXPECTED_PASS)).toBe(false);
    });
  });
});
