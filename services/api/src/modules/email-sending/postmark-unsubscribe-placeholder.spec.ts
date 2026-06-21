import {
  PM_UNSUBSCRIBE_PLACEHOLDER,
  applyBroadcastUnsubscribePlaceholder,
  unsubscribeUrlFromHeader,
} from './postmark-unsubscribe-placeholder.js';

describe('unsubscribeUrlFromHeader', () => {
  it('extracts the http(s) URL from a List-Unsubscribe header value', () => {
    expect(unsubscribeUrlFromHeader('<https://x.com/u/abc>')).toBe('https://x.com/u/abc');
  });

  it('returns null for undefined / empty / mailto-only headers', () => {
    expect(unsubscribeUrlFromHeader(undefined)).toBeNull();
    expect(unsubscribeUrlFromHeader('')).toBeNull();
    expect(unsubscribeUrlFromHeader('<mailto:unsub@x.com>')).toBeNull();
  });

  it('picks the http(s) entry when both mailto and http are present', () => {
    expect(unsubscribeUrlFromHeader('<mailto:u@x.com>, <https://x.com/u/abc>')).toBe(
      'https://x.com/u/abc',
    );
  });
});

describe('applyBroadcastUnsubscribePlaceholder', () => {
  it('replaces the raw URL in text and the escaped URL in html', () => {
    const url = 'https://x.com/u/abc?a=1&b=2';
    const html = `<a href="${url.replace(/&/g, '&amp;')}">Unsubscribe</a>`;
    const text = `Unsubscribe: ${url}`;
    const out = applyBroadcastUnsubscribePlaceholder(html, text, url);
    expect(out.html).toBe(`<a href="${PM_UNSUBSCRIBE_PLACEHOLDER}">Unsubscribe</a>`);
    expect(out.text).toBe(`Unsubscribe: ${PM_UNSUBSCRIBE_PLACEHOLDER}`);
  });

  it('is a no-op when no URL is supplied', () => {
    const html = '<a href="https://x.com/u/abc">Unsubscribe</a>';
    const out = applyBroadcastUnsubscribePlaceholder(html, 'text', null);
    expect(out.html).toBe(html);
    expect(out.text).toBe('text');
  });
});
