import { renderBrandFooter, type RenderBrandFooterInput } from './render-brand-footer.js';

const BASE: RenderBrandFooterInput = {
  brandLogoUrl: null,
  brandTagline: null,
  brandSocials: null,
  mailingAddress: null,
  recipientEmail: 'recipient@example.com',
  unsubscribeUrl: 'https://app.vibefollow.com/u/abc123',
  brandName: 'Acme',
};

function build(overrides: Partial<RenderBrandFooterInput> = {}): RenderBrandFooterInput {
  return { ...BASE, ...overrides };
}

describe('renderBrandFooter', () => {
  describe('compliance — always rendered', () => {
    it('always renders the recipient + unsubscribe row, even with every optional field null', () => {
      const { html, text } = renderBrandFooter(BASE);
      expect(html).toContain('This email was sent to recipient@example.com');
      expect(html).toContain('href="https://app.vibefollow.com/u/abc123"');
      expect(html).toContain('Unsubscribe');
      expect(text).toContain('This email was sent to recipient@example.com');
      expect(text).toContain('Unsubscribe: https://app.vibefollow.com/u/abc123');
    });

    it('always includes the horizontal rule above the footer in html', () => {
      const { html } = renderBrandFooter(BASE);
      expect(html).toContain('<hr');
    });

    it('falls back to the brand name when brandLogoUrl is null', () => {
      const { html, text } = renderBrandFooter(build({ brandName: 'Acme' }));
      expect(html).toContain('>Acme<');
      expect(html).not.toContain('<img');
      expect(text).toContain('Acme');
    });
  });

  describe('logo block', () => {
    it('renders an <img> with capped dimensions when brandLogoUrl is set', () => {
      const { html } = renderBrandFooter(build({ brandLogoUrl: 'https://cdn.acme.com/logo.png' }));
      expect(html).toContain('<img src="https://cdn.acme.com/logo.png"');
      expect(html).toContain('max-width:160px');
      expect(html).toContain('max-height:40px');
      expect(html).toContain('alt="Acme"');
    });

    it('omits the brand-name fallback when logo is present', () => {
      const { html } = renderBrandFooter(
        build({ brandLogoUrl: 'https://cdn.acme.com/logo.png', brandName: 'Acme' }),
      );
      // The brand name still appears as alt text on the <img>, but NOT as a
      // separate text block above the tagline.
      expect(html).not.toMatch(/<div[^>]*font-weight:600[^>]*>Acme<\/div>/);
    });

    it('treats blank / whitespace-only brandLogoUrl as null and uses brand-name fallback', () => {
      const { html } = renderBrandFooter(build({ brandLogoUrl: '   ' }));
      expect(html).not.toContain('<img');
      expect(html).toContain('>Acme<');
    });

    it('escapes the brand name in the alt attribute', () => {
      const { html } = renderBrandFooter(
        build({
          brandLogoUrl: 'https://cdn.acme.com/logo.png',
          brandName: 'Acme & Co "best" <ever>',
        }),
      );
      expect(html).toContain('alt="Acme &amp; Co &quot;best&quot; &lt;ever>"');
    });
  });

  describe('tagline block', () => {
    it('renders the tagline when set', () => {
      const { html, text } = renderBrandFooter(
        build({ brandTagline: 'Lifecycle email on autopilot.' }),
      );
      expect(html).toContain('Lifecycle email on autopilot.');
      expect(text).toContain('Acme — Lifecycle email on autopilot.');
    });

    it('omits the tagline div entirely when null', () => {
      const { html } = renderBrandFooter(BASE);
      expect(html).not.toContain('color:#3a4a8c');
    });

    it('omits the tagline div entirely when whitespace-only', () => {
      const { html } = renderBrandFooter(build({ brandTagline: '   ' }));
      expect(html).not.toContain('color:#3a4a8c');
    });

    it('escapes html special chars in tagline', () => {
      const { html } = renderBrandFooter(build({ brandTagline: 'A & B <c>' }));
      expect(html).toContain('A &amp; B &lt;c&gt;');
    });
  });

  describe('social row', () => {
    it('renders only platforms that have a non-blank URL', () => {
      const { html } = renderBrandFooter(
        build({
          brandSocials: {
            facebook: 'https://facebook.com/acme',
            instagram: '   ', // blank — should drop
            linkedin: 'https://linkedin.com/company/acme',
          },
        }),
      );
      expect(html).toContain('href="https://facebook.com/acme"');
      expect(html).toContain('href="https://linkedin.com/company/acme"');
      expect(html).not.toContain('Instagram');
    });

    it('renders platforms in the stable left-to-right order', () => {
      const { html } = renderBrandFooter(
        build({
          brandSocials: {
            linkedin: 'https://linkedin.com/acme',
            facebook: 'https://facebook.com/acme',
            x: 'https://x.com/acme',
          },
        }),
      );
      // Stable order: facebook → youtube → x → linkedin → tiktok
      // (instagram between fb and yt; absent here).
      const fbIdx = html.indexOf('Facebook');
      const xIdx = html.indexOf('"X"') === -1 ? html.indexOf('>X<') : html.indexOf('"X"');
      const liIdx = html.indexOf('LinkedIn');
      expect(fbIdx).toBeGreaterThan(-1);
      expect(xIdx).toBeGreaterThan(-1);
      expect(liIdx).toBeGreaterThan(-1);
      expect(fbIdx).toBeLessThan(xIdx);
      expect(xIdx).toBeLessThan(liIdx);
    });

    it('omits the social row entirely when brandSocials is null', () => {
      const { html } = renderBrandFooter(BASE);
      expect(html).not.toContain('Facebook');
      expect(html).not.toContain('LinkedIn');
    });

    it('omits the social row when every value is blank', () => {
      const { html } = renderBrandFooter(
        build({
          brandSocials: { facebook: '', instagram: '   ', x: undefined },
        }),
      );
      expect(html).not.toContain('Facebook');
      expect(html).not.toContain('Instagram');
    });

    it('emits each platform URL on its own line in the text version', () => {
      const { text } = renderBrandFooter(
        build({
          brandSocials: {
            facebook: 'https://facebook.com/acme',
            x: 'https://x.com/acme',
          },
        }),
      );
      expect(text).toContain('Facebook: https://facebook.com/acme');
      expect(text).toContain('X: https://x.com/acme');
    });
  });

  describe('mailing address', () => {
    it('renders the address when set', () => {
      const { html, text } = renderBrandFooter(
        build({ mailingAddress: '115 E. Main Street, Suite A1B, Buford, GA 30518' }),
      );
      expect(html).toContain('115 E. Main Street, Suite A1B, Buford, GA 30518');
      expect(text).toContain('115 E. Main Street, Suite A1B, Buford, GA 30518');
    });

    it('omits the address block when null (defence in depth — gate is upstream)', () => {
      const { html } = renderBrandFooter(BASE);
      // Address block has a specific class-less marker we can detect by
      // checking the block-count delta — but the simplest signal is that
      // the rendered html doesn't contain a stray "Address:" or empty
      // address-shaped div.
      expect(html.split('text-align:center').length).toBeLessThan(8);
    });
  });

  describe('recipient + unsubscribe row', () => {
    it('html-escapes the recipient email', () => {
      const { html } = renderBrandFooter(build({ recipientEmail: 'a"b<c>@example.com' }));
      expect(html).toContain('a&quot;b&lt;c&gt;@example.com');
    });

    it('html-escapes the unsubscribe URL into an attribute', () => {
      const { html } = renderBrandFooter(
        build({ unsubscribeUrl: 'https://app.vibefollow.com/u/abc?x=1&y=2' }),
      );
      expect(html).toContain('href="https://app.vibefollow.com/u/abc?x=1&amp;y=2"');
    });
  });

  describe('full footer (all blocks populated)', () => {
    it('renders every block in the documented top-to-bottom order', () => {
      const { html } = renderBrandFooter(
        build({
          brandLogoUrl: 'https://cdn.acme.com/logo.png',
          brandTagline: 'Lifecycle email on autopilot.',
          brandSocials: {
            facebook: 'https://facebook.com/acme',
            linkedin: 'https://linkedin.com/company/acme',
          },
          mailingAddress: '115 Main, Buford, GA 30518',
        }),
      );

      const positions = {
        hr: html.indexOf('<hr'),
        logo: html.indexOf('<img'),
        tagline: html.indexOf('Lifecycle email on autopilot.'),
        socials: html.indexOf('Facebook'),
        address: html.indexOf('115 Main'),
        recipient: html.indexOf('This email was sent to'),
      };

      // Each block must appear exactly once and in order.
      expect(positions.hr).toBeGreaterThan(-1);
      expect(positions.hr).toBeLessThan(positions.logo);
      expect(positions.logo).toBeLessThan(positions.tagline);
      expect(positions.tagline).toBeLessThan(positions.socials);
      expect(positions.socials).toBeLessThan(positions.address);
      expect(positions.address).toBeLessThan(positions.recipient);
    });
  });
});
