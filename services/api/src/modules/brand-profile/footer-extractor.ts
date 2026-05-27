/**
 * Footer extractor — pure functions that pull candidate values for the
 * email-footer settings (brand logo, tagline, social URLs, mailing
 * address) out of raw HTML. No I/O, no deps beyond a regex toolkit.
 *
 * The orchestrating service (see `footer-scrape.service.ts`) fetches the
 * homepage + a few sub-pages and feeds them in here; the founder then
 * reviews the suggestions in the settings UI before any value lands on
 * `Setting`. See docs/email-footer-2026-05-27.md.
 *
 * Each extractor is best-effort and tolerant of malformed HTML — most
 * real-world founder homepages aren't valid XHTML. We return null rather
 * than throw whenever a candidate can't be found.
 */

export interface FooterScrapeCandidates {
  brandLogoUrl: string | null;
  brandTagline: string | null;
  brandSocials: {
    facebook?: string;
    instagram?: string;
    x?: string;
    linkedin?: string;
    youtube?: string;
    tiktok?: string;
  };
  mailingAddress: string | null;
}

// ── Public surface ───────────────────────────────────────────────────────────

/**
 * Run all four extractors against a single page's HTML. `baseUrl` is used
 * to resolve relative href / src attributes.
 *
 * Mailing-address extraction is opt-in (off by default): the homepage rarely
 * carries the address, so callers should pass HTML from /contact / /privacy /
 * /terms separately and reduce results.
 */
export function extractFooterCandidates(html: string, baseUrl: string): FooterScrapeCandidates {
  return {
    brandLogoUrl: extractLogoUrl(html, baseUrl),
    brandTagline: extractTagline(html),
    brandSocials: extractSocials(html),
    mailingAddress: extractMailingAddress(html),
  };
}

// ── Logo ─────────────────────────────────────────────────────────────────────

/**
 * Prefer (in order):
 *   1. `<link rel="icon">` with sizes ≥ 64×64 (small favicons render as
 *      noise in email)
 *   2. `<meta property="og:logo">`
 *   3. `<meta property="og:image">` — typically the social-card
 *      wordmark, the right pick for an email footer
 *   4. `<link rel="icon">` without `sizes` — usually a favicon, low
 *      visual quality but better than nothing
 *
 * Order matters: an unsized `<link rel="icon">` (often a 32×32 favicon
 * meant for the browser tab) renders as a tiny smudge in an email
 * footer next to a proper wordmark. og:image is almost always the
 * social-card wordmark and visually correct at footer scale, so we
 * prefer it whenever a sized icon isn't available. Without this
 * ordering, getvibeseo.com served `/logo.avif` (a stylized "V" mark)
 * over `/vibeseo/logo-full.png` (the wordmark) — see 2026-05-28.
 *
 * Returns the URL resolved against `baseUrl`.
 */
export function extractLogoUrl(html: string, baseUrl: string): string | null {
  // Tier 1 — `<link rel="icon" sizes="192x192">` (or `sizes="any"`).
  // We only return on a confirmed-large size; an unsized tag falls
  // through to the tier 4 fallback below.
  for (const match of iterateMatches(/<link\s+[^>]*rel=["'][^"']*icon[^"']*["'][^>]*?>/gi, html)) {
    const sizes = attr(match[0], 'sizes');
    if (!sizes) continue; // unsized → defer to tier 4
    if (!sizesMeetsMinimum(sizes, 64)) continue; // too small
    const href = attr(match[0], 'href');
    if (href) return resolveUrl(href, baseUrl);
  }

  // Tier 2 — og:logo (rarely set in practice).
  const ogLogo = metaProperty(html, 'og:logo');
  if (ogLogo) return resolveUrl(ogLogo, baseUrl);

  // Tier 3 — og:image. The social-card image is usually the full
  // wordmark, sized for sharing previews — exactly the right
  // proportions for an email footer.
  const ogImage = metaProperty(html, 'og:image');
  if (ogImage) return resolveUrl(ogImage, baseUrl);

  // Tier 4 — any `<link rel="icon">` without sizes (last resort).
  const fallback = firstMatch(/<link\s+[^>]*rel=["'][^"']*icon[^"']*["'][^>]*?>/i, html);
  if (fallback) {
    const href = attr(fallback, 'href');
    if (href) return resolveUrl(href, baseUrl);
  }

  return null;
}

// ── Tagline ──────────────────────────────────────────────────────────────────

/**
 * Prefer `og:description` (founder-authored, marketing-shaped) over
 * `meta[name="description"]` (often verbose SEO copy). Truncate to 80 chars
 * to match the Setting.brandTagline CHECK constraint.
 */
export function extractTagline(html: string): string | null {
  const og = metaProperty(html, 'og:description');
  if (og) return truncate(og, 80);

  const meta = metaName(html, 'description');
  if (meta) {
    // First sentence of a longer meta description tends to read as a tagline.
    const firstSentence = meta.split(/(?<=[.!?])\s+/)[0]?.trim() ?? meta;
    return truncate(firstSentence, 80);
  }

  return null;
}

// ── Socials ──────────────────────────────────────────────────────────────────

const SOCIAL_HOST_MAP: Array<{
  platform: keyof FooterScrapeCandidates['brandSocials'];
  hosts: string[];
}> = [
  { platform: 'facebook', hosts: ['facebook.com', 'fb.com'] },
  { platform: 'instagram', hosts: ['instagram.com'] },
  { platform: 'x', hosts: ['x.com', 'twitter.com'] },
  { platform: 'linkedin', hosts: ['linkedin.com'] },
  { platform: 'youtube', hosts: ['youtube.com', 'youtu.be'] },
  { platform: 'tiktok', hosts: ['tiktok.com'] },
];

/**
 * Scan all `<a href>` values in the document for known social hosts.
 *
 * Why we don't scope to `<footer>` only: many founders mount social icons in
 * a sticky sidebar or a "follow us" widget that lives outside `<footer>`.
 * Whole-document scan with a known host allowlist has higher recall and the
 * false-positive risk is bounded (an article mentioning facebook.com slips
 * through, but the founder reviews suggestions before saving).
 */
export function extractSocials(html: string): FooterScrapeCandidates['brandSocials'] {
  const out: FooterScrapeCandidates['brandSocials'] = {};
  for (const match of iterateMatches(/<a\s+[^>]*href=["']([^"']+)["']/gi, html)) {
    const href = match[1];
    if (!href) continue;
    const normalized = normalizeSocialUrl(href);
    if (!normalized) continue;
    for (const { platform, hosts } of SOCIAL_HOST_MAP) {
      if (out[platform]) continue; // first match wins per platform
      const lower = normalized.toLowerCase();
      if (hosts.some((host) => lower.includes(`//${host}/`) || lower.includes(`//www.${host}/`))) {
        out[platform] = normalized;
      }
    }
  }
  return out;
}

// ── Mailing address ──────────────────────────────────────────────────────────

/**
 * US-style address: looks for a `City, ST 12345` token and pulls a
 * preceding-line window around it. The window is the smallest line range
 * that contains a street-number-shaped pattern (a leading digit followed
 * by 1+ letters) and the ZIP. Returns null when no ZIP pattern matches.
 *
 * Best-effort only. International addresses are out of scope (no
 * universal regex), so callers should treat this as a "we found this —
 * please confirm" suggestion and never auto-apply.
 */
export function extractMailingAddress(html: string): string | null {
  // Strip tags so we can window over lines of plain text.
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|td|address)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\r/g, '');

  const ZIP_RE = /\b([A-Za-z][A-Za-z .'-]+),\s*([A-Z]{2})\s+(\d{5}(?:-\d{4})?)\b/;
  const zipMatch = text.match(ZIP_RE);
  if (!zipMatch) return null;

  const zipIdx = text.indexOf(zipMatch[0]);
  // Grab a 200-char lookback to capture the street line; that's usually
  // enough for "<street>\n<city, ST zip>".
  const start = Math.max(0, zipIdx - 200);
  const window_ = text.slice(start, zipIdx + zipMatch[0].length);

  // Within the window, find the smallest line range that contains both a
  // street-number-shaped prefix and the city/state/ZIP.
  const lines = window_
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const STREET_RE = /^\d+\s+[A-Za-z]/;
  let streetIdx = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (STREET_RE.test(lines[i])) {
      streetIdx = i;
      break;
    }
  }
  if (streetIdx === -1) {
    // Fallback: return the city,state,zip line alone — better than nothing,
    // founder edits in the UI.
    return zipMatch[0];
  }
  // Concatenate street → city/state/ZIP with a comma+space; drop intermediate
  // lines that aren't address-shaped (often nav text bleeding in).
  return `${lines[streetIdx]}, ${zipMatch[0]}`;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function metaProperty(html: string, property: string): string | null {
  const re = new RegExp(`<meta\\s+[^>]*property=["']${escapeRegex(property)}["'][^>]*?>`, 'i');
  const tag = firstMatch(re, html);
  return tag ? attr(tag, 'content') : null;
}

function metaName(html: string, name: string): string | null {
  const re = new RegExp(`<meta\\s+[^>]*name=["']${escapeRegex(name)}["'][^>]*?>`, 'i');
  const tag = firstMatch(re, html);
  return tag ? attr(tag, 'content') : null;
}

function attr(tag: string, name: string): string | null {
  const re = new RegExp(`${escapeRegex(name)}=(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = re.exec(tag);
  if (!m) return null;
  return decodeEntities(m[1] ?? m[2] ?? m[3] ?? '');
}

function firstMatch(re: RegExp, input: string): string | null {
  const m = re.exec(input);
  return m ? m[0] : null;
}

function* iterateMatches(re: RegExp, input: string): Generator<RegExpExecArray> {
  let m: RegExpExecArray | null;
  while ((m = re.exec(input)) !== null) {
    yield m;
    if (m.index === re.lastIndex) re.lastIndex++; // safety against zero-width
  }
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function resolveUrl(href: string, baseUrl: string): string {
  try {
    return new URL(href, baseUrl).toString();
  } catch {
    return href;
  }
}

function normalizeSocialUrl(href: string): string | null {
  const trimmed = href.trim();
  if (!trimmed) return null;
  // mailto: / tel: / javascript: are obviously not social URLs.
  if (/^(?:mailto|tel|javascript):/i.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.toString();
  } catch {
    return null;
  }
}

function sizesMeetsMinimum(sizes: string, min: number): boolean {
  // sizes="192x192" or "192x192 96x96 64x64" — accept if any token meets min.
  const tokens = sizes.split(/\s+/);
  for (const token of tokens) {
    const m = /^(\d+)x(\d+)$/i.exec(token);
    if (m) {
      const w = Number(m[1]);
      const h = Number(m[2]);
      if (w >= min && h >= min) return true;
    }
  }
  // `sizes="any"` means SVG-equivalent (scales to any size) → accept.
  return /\bany\b/i.test(sizes);
}

function truncate(s: string, n: number): string {
  const trimmed = s.trim();
  return trimmed.length <= n ? trimmed : trimmed.slice(0, n - 1) + '…';
}
