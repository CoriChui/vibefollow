import { normalizePrimaryUrl } from './normalize-primary-url.js';

describe('normalizePrimaryUrl', () => {
  it('returns null for null / undefined / empty / whitespace-only input', () => {
    expect(normalizePrimaryUrl(null)).toBeNull();
    expect(normalizePrimaryUrl(undefined)).toBeNull();
    expect(normalizePrimaryUrl('')).toBeNull();
    expect(normalizePrimaryUrl('   ')).toBeNull();
  });

  it('adds https:// to bare hostnames', () => {
    expect(normalizePrimaryUrl('acme.com')).toBe('https://acme.com/');
    expect(normalizePrimaryUrl('www.acme.com')).toBe('https://www.acme.com/');
    expect(normalizePrimaryUrl('Acme.Com')).toBe('https://acme.com/');
  });

  it('preserves https:// and http://', () => {
    expect(normalizePrimaryUrl('https://acme.com')).toBe('https://acme.com/');
    expect(normalizePrimaryUrl('http://acme.com')).toBe('http://acme.com/');
  });

  it('preserves paths and query strings', () => {
    expect(normalizePrimaryUrl('https://acme.com/app/dashboard')).toBe(
      'https://acme.com/app/dashboard',
    );
    expect(normalizePrimaryUrl('https://acme.com/?ref=email')).toBe('https://acme.com/?ref=email');
  });

  it('strips fragments', () => {
    expect(normalizePrimaryUrl('https://acme.com/app#section')).toBe('https://acme.com/app');
  });

  it('trims surrounding whitespace', () => {
    expect(normalizePrimaryUrl('  https://acme.com  ')).toBe('https://acme.com/');
  });

  it('rejects placeholder-like values', () => {
    expect(normalizePrimaryUrl('https://')).toBeNull();
    expect(normalizePrimaryUrl('http://')).toBeNull();
    expect(normalizePrimaryUrl('localhost')).toBeNull();
    expect(normalizePrimaryUrl('http://localhost:3000')).toBeNull();
    expect(normalizePrimaryUrl('https://nohost')).toBeNull(); // no TLD dot
  });

  it('rejects non-http schemes', () => {
    expect(normalizePrimaryUrl('ftp://acme.com')).toBeNull();
    expect(normalizePrimaryUrl('mailto:hi@acme.com')).toBeNull();
    expect(normalizePrimaryUrl('javascript:alert(1)')).toBeNull();
  });
});
