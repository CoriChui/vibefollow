import {
  extractFooterCandidates,
  extractLogoUrl,
  extractMailingAddress,
  extractSocials,
  extractTagline,
} from './footer-extractor.js';

describe('footer-extractor', () => {
  describe('extractLogoUrl', () => {
    it('prefers `<link rel="icon" sizes="192x192">` over og:image', () => {
      const html = `
        <link rel="icon" sizes="192x192" href="/icon-192.png">
        <meta property="og:image" content="https://example.com/og.png">
      `;
      expect(extractLogoUrl(html, 'https://example.com')).toBe('https://example.com/icon-192.png');
    });

    it('falls back to og:logo when no high-res icon is set', () => {
      const html = `
        <meta property="og:logo" content="https://example.com/logo.svg">
        <meta property="og:image" content="https://example.com/og.png">
      `;
      expect(extractLogoUrl(html, 'https://example.com')).toBe('https://example.com/logo.svg');
    });

    it('falls back to og:image when no link rel="icon" and no og:logo', () => {
      const html = `<meta property="og:image" content="https://example.com/og.png">`;
      expect(extractLogoUrl(html, 'https://example.com')).toBe('https://example.com/og.png');
    });

    it('skips small favicons (sizes < 64×64) when a larger candidate exists', () => {
      const html = `
        <link rel="icon" sizes="16x16" href="/favicon.ico">
        <meta property="og:logo" content="https://example.com/logo.png">
      `;
      expect(extractLogoUrl(html, 'https://example.com')).toBe('https://example.com/logo.png');
    });

    it('returns null when no logo source is found', () => {
      const html = '<p>nothing here</p>';
      expect(extractLogoUrl(html, 'https://example.com')).toBeNull();
    });

    it('resolves relative URLs against baseUrl', () => {
      const html = `<link rel="icon" sizes="192x192" href="./logo.png">`;
      expect(extractLogoUrl(html, 'https://example.com/foo/')).toBe(
        'https://example.com/foo/logo.png',
      );
    });

    // Regression: getvibeseo.com (2026-05-28) — the homepage shipped
    // `<link rel="icon" href="/logo.avif">` (no sizes, favicon-style
    // "V" mark) alongside `<meta property="og:image" content=".../logo-
    // full.png">` (full wordmark). Old extractor picked the unsized
    // icon and the footer rendered a tiny smudge. og:image must win
    // over an unsized `<link rel="icon">`.
    it('prefers og:image over a `<link rel="icon">` without a sizes attribute', () => {
      const html = `
        <link rel="icon" type="image/avif+xml" href="/logo.avif">
        <meta property="og:image" content="https://example.com/logo-full.png">
      `;
      expect(extractLogoUrl(html, 'https://example.com')).toBe('https://example.com/logo-full.png');
    });

    it('falls back to the unsized `<link rel="icon">` only when no og:image exists', () => {
      const html = `<link rel="icon" href="/favicon.png">`;
      expect(extractLogoUrl(html, 'https://example.com')).toBe('https://example.com/favicon.png');
    });
  });

  describe('extractTagline', () => {
    it('prefers og:description over meta description', () => {
      const html = `
        <meta property="og:description" content="Lifecycle email on autopilot.">
        <meta name="description" content="The world's leading email automation platform.">
      `;
      expect(extractTagline(html)).toBe('Lifecycle email on autopilot.');
    });

    it('falls back to the first sentence of meta description', () => {
      const html = `
        <meta name="description" content="Best in class email sending. Trusted by 5000 customers. Try free.">
      `;
      expect(extractTagline(html)).toBe('Best in class email sending.');
    });

    it('truncates to 80 chars (matches DB CHECK constraint)', () => {
      const long =
        'This is a very long og description that exceeds the 80 character cap for taglines and should get truncated.';
      const html = `<meta property="og:description" content="${long}">`;
      const result = extractTagline(html);
      expect(result).not.toBeNull();
      expect(result!.length).toBeLessThanOrEqual(80);
    });

    it('returns null when neither meta tag is present', () => {
      expect(extractTagline('<p>nothing</p>')).toBeNull();
    });
  });

  describe('extractSocials', () => {
    it('finds facebook / instagram / x / linkedin / youtube / tiktok URLs', () => {
      const html = `
        <a href="https://facebook.com/acme">FB</a>
        <a href="https://instagram.com/acme">IG</a>
        <a href="https://x.com/acme">X</a>
        <a href="https://linkedin.com/company/acme">LI</a>
        <a href="https://youtube.com/@acme">YT</a>
        <a href="https://tiktok.com/@acme">TT</a>
      `;
      const result = extractSocials(html);
      expect(result.facebook).toBe('https://facebook.com/acme');
      expect(result.instagram).toBe('https://instagram.com/acme');
      expect(result.x).toBe('https://x.com/acme');
      expect(result.linkedin).toBe('https://linkedin.com/company/acme');
      expect(result.youtube).toBe('https://youtube.com/@acme');
      expect(result.tiktok).toBe('https://tiktok.com/@acme');
    });

    it('treats twitter.com as the x slot (handles pre-rebrand homepages)', () => {
      const html = `<a href="https://twitter.com/acme">Twitter</a>`;
      expect(extractSocials(html).x).toBe('https://twitter.com/acme');
    });

    it('handles fb.com (shortlink) for facebook', () => {
      const html = `<a href="https://fb.com/acme">fb</a>`;
      expect(extractSocials(html).facebook).toBe('https://fb.com/acme');
    });

    it('takes the first match per platform (founders sometimes link the same network twice)', () => {
      const html = `
        <a href="https://facebook.com/page-1">a</a>
        <a href="https://facebook.com/page-2">b</a>
      `;
      expect(extractSocials(html).facebook).toBe('https://facebook.com/page-1');
    });

    it('ignores non-social hrefs and javascript:/mailto: links', () => {
      const html = `
        <a href="https://example.com/about">About</a>
        <a href="mailto:hi@example.com">Email</a>
        <a href="javascript:void(0)">JS</a>
      `;
      const result = extractSocials(html);
      expect(Object.keys(result)).toHaveLength(0);
    });

    it('returns an empty object when no socials are present', () => {
      expect(extractSocials('<p>nothing</p>')).toEqual({});
    });
  });

  describe('extractMailingAddress', () => {
    it('pulls a street + city/state/ZIP pair when both are present', () => {
      const html = `
        <footer>
          <p>115 E. Main Street, Suite A1B</p>
          <p>Buford, GA 30518</p>
        </footer>
      `;
      const result = extractMailingAddress(html);
      expect(result).toContain('115 E. Main Street');
      expect(result).toContain('Buford, GA 30518');
    });

    it('handles inline addresses with a single comma between street and city', () => {
      const html = `<p>123 Main Street, Buford, GA 30518</p>`;
      const result = extractMailingAddress(html);
      expect(result).toContain('123 Main Street');
      expect(result).toContain('Buford, GA 30518');
    });

    it('handles ZIP+4 format', () => {
      const html = `<p>123 Main Street\nBuford, GA 30518-1234</p>`;
      const result = extractMailingAddress(html);
      expect(result).toContain('30518-1234');
    });

    it('returns null when no US ZIP pattern matches', () => {
      const html = `<p>Some address without a US ZIP</p>`;
      expect(extractMailingAddress(html)).toBeNull();
    });

    it('falls back to the city/state/ZIP line alone when no street is found', () => {
      const html = `<footer>Buford, GA 30518</footer>`;
      // Without a preceding street line, returns the bare city/state/zip
      // rather than null — better than nothing; founder edits in the UI.
      expect(extractMailingAddress(html)).toBe('Buford, GA 30518');
    });
  });

  describe('extractFooterCandidates (integration)', () => {
    it('returns every field populated when the page has all of them', () => {
      const html = `
        <html>
          <head>
            <link rel="icon" sizes="192x192" href="/icon.png">
            <meta property="og:description" content="Lifecycle email on autopilot.">
          </head>
          <body>
            <footer>
              <a href="https://facebook.com/acme">FB</a>
              <a href="https://linkedin.com/company/acme">LI</a>
              <p>115 E. Main Street</p>
              <p>Buford, GA 30518</p>
            </footer>
          </body>
        </html>
      `;
      const result = extractFooterCandidates(html, 'https://acme.com');
      expect(result.brandLogoUrl).toBe('https://acme.com/icon.png');
      expect(result.brandTagline).toBe('Lifecycle email on autopilot.');
      expect(result.brandSocials.facebook).toBe('https://facebook.com/acme');
      expect(result.brandSocials.linkedin).toBe('https://linkedin.com/company/acme');
      expect(result.mailingAddress).toContain('115 E. Main Street');
    });

    it('returns nulls for missing fields without throwing', () => {
      const result = extractFooterCandidates('<html><body></body></html>', 'https://acme.com');
      expect(result.brandLogoUrl).toBeNull();
      expect(result.brandTagline).toBeNull();
      expect(result.brandSocials).toEqual({});
      expect(result.mailingAddress).toBeNull();
    });
  });
});
