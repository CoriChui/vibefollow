import { sanitizeBodyHtmlLinks } from './sanitize-body-html-links.js';

const FALLBACK = 'https://example.com/start';

describe('sanitizeBodyHtmlLinks', () => {
  it('returns input unchanged when no anchor tags are present', () => {
    const html = '<p>Hello world</p>';
    const result = sanitizeBodyHtmlLinks(html, FALLBACK);
    expect(result.html).toBe(html);
    expect(result.fixedCount).toBe(0);
    expect(result.fixedSamples).toEqual([]);
  });

  it('leaves absolute https URLs alone — even cross-domain', () => {
    const html = '<a href="https://other.com/foo">click</a>';
    const result = sanitizeBodyHtmlLinks(html, FALLBACK);
    expect(result.html).toBe(html);
    expect(result.fixedCount).toBe(0);
  });

  it('leaves http and mailto URLs alone', () => {
    const html = '<a href="http://acme.io">a</a><a href="mailto:hi@acme.io">b</a>';
    const result = sanitizeBodyHtmlLinks(html, FALLBACK);
    expect(result.html).toBe(html);
    expect(result.fixedCount).toBe(0);
  });

  it('rewrites href="#" — the VibeSEO failure mode', () => {
    const html = '<a href="#">Start optimizing now</a>';
    const result = sanitizeBodyHtmlLinks(html, FALLBACK);
    expect(result.html).toBe(`<a href="${FALLBACK}">Start optimizing now</a>`);
    expect(result.fixedCount).toBe(1);
    expect(result.fixedSamples).toEqual(['#']);
  });

  it('rewrites href="" (empty href)', () => {
    const html = '<a href="">click</a>';
    const result = sanitizeBodyHtmlLinks(html, FALLBACK);
    expect(result.html).toBe(`<a href="${FALLBACK}">click</a>`);
    expect(result.fixedCount).toBe(1);
  });

  it('rewrites same-page anchors (#section)', () => {
    const html = '<a href="#features">read more</a>';
    const result = sanitizeBodyHtmlLinks(html, FALLBACK);
    expect(result.html).toBe(`<a href="${FALLBACK}">read more</a>`);
    expect(result.fixedCount).toBe(1);
  });

  it('rewrites javascript: and data: schemes', () => {
    const html = '<a href="javascript:alert(1)">a</a><a href="data:text/html,<x>">b</a>';
    const result = sanitizeBodyHtmlLinks(html, FALLBACK);
    expect(result.fixedCount).toBe(2);
    expect(result.html).not.toContain('javascript:');
    expect(result.html).not.toContain('data:');
    expect(result.html).toContain(`href="${FALLBACK}"`);
  });

  it('rewrites relative URLs — they have no base in an email body', () => {
    const html = '<a href="/dashboard">a</a><a href="./settings">b</a><a href="../foo">c</a>';
    const result = sanitizeBodyHtmlLinks(html, FALLBACK);
    expect(result.fixedCount).toBe(3);
    expect(result.html).not.toMatch(/href="\/dashboard"/);
    expect(result.html).not.toMatch(/href="\.\//);
    expect(result.html).not.toMatch(/href="\.\.\//);
  });

  it('handles single-quoted hrefs', () => {
    const html = "<a href='#'>x</a>";
    const result = sanitizeBodyHtmlLinks(html, FALLBACK);
    expect(result.html).toBe(`<a href="${FALLBACK}">x</a>`);
    expect(result.fixedCount).toBe(1);
  });

  it('handles unquoted hrefs', () => {
    const html = '<a href=#>x</a>';
    const result = sanitizeBodyHtmlLinks(html, FALLBACK);
    expect(result.html).toBe(`<a href="${FALLBACK}">x</a>`);
    expect(result.fixedCount).toBe(1);
  });

  it('injects href when the anchor has no href attribute at all', () => {
    const html = '<a class="cta">Get started</a>';
    const result = sanitizeBodyHtmlLinks(html, FALLBACK);
    expect(result.html).toContain(`href="${FALLBACK}"`);
    expect(result.html).toContain('class="cta"');
    expect(result.fixedCount).toBe(1);
  });

  it('preserves other attributes (class, style, target, data-*) on rewrite', () => {
    const html = '<a href="#" class="cta" style="color:red" target="_blank" data-id="42">click</a>';
    const result = sanitizeBodyHtmlLinks(html, FALLBACK);
    expect(result.fixedCount).toBe(1);
    expect(result.html).toContain('class="cta"');
    expect(result.html).toContain('style="color:red"');
    expect(result.html).toContain('target="_blank"');
    expect(result.html).toContain('data-id="42"');
    expect(result.html).toContain(`href="${FALLBACK}"`);
  });

  it('handles mixed valid and invalid anchors in the same body', () => {
    const html =
      '<a href="https://valid.com/a">one</a> and <a href="#">two</a> and <a href="https://valid.com/b">three</a>';
    const result = sanitizeBodyHtmlLinks(html, FALLBACK);
    expect(result.fixedCount).toBe(1);
    expect(result.html).toContain('https://valid.com/a');
    expect(result.html).toContain('https://valid.com/b');
    expect(result.html).toContain(`href="${FALLBACK}">two`);
  });

  it('caps fixedSamples at 5 entries and truncates each to 80 chars', () => {
    const longBad = 'javascript:' + 'x'.repeat(200);
    const html = [
      '<a href="#a">1</a>',
      '<a href="#b">2</a>',
      '<a href="#c">3</a>',
      '<a href="#d">4</a>',
      '<a href="#e">5</a>',
      `<a href="${longBad}">6</a>`,
      '<a href="#g">7</a>',
    ].join('');
    const result = sanitizeBodyHtmlLinks(html, FALLBACK);
    expect(result.fixedCount).toBe(7);
    expect(result.fixedSamples).toHaveLength(5);
    for (const sample of result.fixedSamples) {
      expect(sample.length).toBeLessThanOrEqual(81); // 80 + the truncation ellipsis
    }
  });

  it('html-escapes the fallback URL when rewriting (defence against odd cta_url values)', () => {
    const html = '<a href="#">x</a>';
    const result = sanitizeBodyHtmlLinks(html, 'https://example.com/?a=1&b=2');
    expect(result.html).toContain('href="https://example.com/?a=1&amp;b=2"');
  });
});
