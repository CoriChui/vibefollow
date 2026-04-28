/**
 * Word-count spec.
 *
 * `bodyTextWordCount` is re-exported from @ai-revenue-manager/shared.
 * The shared package owns the canonical implementation and its comprehensive
 * tests. This spec verifies that the re-export works correctly and that the
 * canonical behaviour (split on whitespace, trim, multi-line) is preserved as
 * expected by the ai-engine validators.
 */

import { bodyTextWordCount } from './word-count.js';

describe('bodyTextWordCount (re-export from @ai-revenue-manager/shared)', () => {
  it('counts words split on single spaces', () => {
    expect(bodyTextWordCount('hello world foo')).toBe(3);
  });

  it('counts words split on multiple spaces', () => {
    expect(bodyTextWordCount('hello   world')).toBe(2);
  });

  it('counts words split on tabs', () => {
    expect(bodyTextWordCount('hello\tworld\tfoo')).toBe(3);
  });

  it('counts words split on newlines (multi-line text)', () => {
    expect(bodyTextWordCount('line one\nline two\nline three')).toBe(6);
  });

  it('strips leading whitespace before counting', () => {
    expect(bodyTextWordCount('   hello world')).toBe(2);
  });

  it('strips trailing whitespace before counting', () => {
    expect(bodyTextWordCount('hello world   ')).toBe(2);
  });

  it('returns 0 for empty string', () => {
    expect(bodyTextWordCount('')).toBe(0);
  });

  it('returns 0 for whitespace-only string', () => {
    expect(bodyTextWordCount('   \n\t  ')).toBe(0);
  });

  it('returns 1 for a single word', () => {
    expect(bodyTextWordCount('hello')).toBe(1);
  });

  it('counts exactly 150 words correctly', () => {
    const text = Array.from({ length: 150 }, (_, i) => `word${i}`).join(' ');
    expect(bodyTextWordCount(text)).toBe(150);
  });

  it('counts exactly 151 words correctly', () => {
    const text = Array.from({ length: 151 }, (_, i) => `word${i}`).join(' ');
    expect(bodyTextWordCount(text)).toBe(151);
  });

  it('handles mixed whitespace delimiters (spaces, tabs, newlines)', () => {
    expect(bodyTextWordCount('a\tb\n c  d')).toBe(4);
  });

  it('treats punctuation attached to a word as part of that word', () => {
    // "hello," is one token when splitting on whitespace
    expect(bodyTextWordCount('hello, world!')).toBe(2);
  });
});
