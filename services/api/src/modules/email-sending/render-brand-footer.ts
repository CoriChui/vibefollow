/**
 * renderBrandFooter — shared footer block used by every outbound email.
 *
 * Inputs come from `Setting` (per-project, founder-managed) plus per-send
 * `recipientEmail` and `unsubscribeUrl`. The rendered footer has five
 * stacked blocks: logo, tagline, social row, mailing address, and the
 * recipient+unsubscribe row. Optional blocks (logo, tagline, socials)
 * drop out silently when their field is null/empty; the address and
 * unsubscribe rows always render.
 *
 * See docs/email-footer-2026-05-27.md for the full design rationale.
 *
 * Render constraints:
 *   - Inline styles only — many email clients strip <style> blocks.
 *   - Table-based layout for Outlook compat (matches the MJML skeletons
 *     in the templates module).
 *   - No external CSS, no SVG (Outlook 2007-2019 don't render SVG).
 *   - Plain-text version is rendered in parallel and must contain the
 *     same compliance info (address + unsubscribe URL + recipient).
 */

/**
 * Platform slot -> founder-supplied profile URL. Stored on
 * `Setting.brandSocials` as a JSONB blob; absent / empty values omit
 * that platform from the rendered row. Ordering of keys here is the
 * render order so changing it changes how the row reads left-to-right.
 */
export interface BrandSocials {
  facebook?: string;
  instagram?: string;
  x?: string;
  linkedin?: string;
  youtube?: string;
  tiktok?: string;
}

const SOCIAL_LABEL: Record<keyof BrandSocials, string> = {
  facebook: 'Facebook',
  instagram: 'Instagram',
  x: 'X',
  linkedin: 'LinkedIn',
  youtube: 'YouTube',
  tiktok: 'TikTok',
};

/**
 * Stable render order — left to right in the footer. Matches the
 * Calendly reference from 2026-05-27.
 */
const SOCIAL_ORDER: ReadonlyArray<keyof BrandSocials> = [
  'facebook',
  'instagram',
  'youtube',
  'x',
  'linkedin',
  'tiktok',
];

export interface RenderBrandFooterInput {
  /**
   * Direct URL to the brand logo. When present, renders as an <img> at
   * the top of the footer with max-width 160 / max-height 40 (so a
   * tall logo doesn't blow up the footer). When null, falls back to
   * rendering the brand name as text.
   */
  brandLogoUrl: string | null;
  /** Short tagline rendered under the logo. Ignored when null or blank. */
  brandTagline: string | null;
  /** Per-platform profile URLs. Ignored when null or every value is blank. */
  brandSocials: BrandSocials | null;
  /**
   * CAN-SPAM mailing address. The send-orchestrator gates drafts when
   * this is null, but the renderer remains null-safe — if it's somehow
   * called with a null address, the address row drops out (rather than
   * shipping a half-rendered "Address: " line). Defence in depth.
   */
  mailingAddress: string | null;
  /** Recipient email — rendered in the "This email was sent to {…}" row. */
  recipientEmail: string;
  /** RFC 8058 one-click unsubscribe URL — already absolute http(s). */
  unsubscribeUrl: string;
  /** Brand display name. Used when `brandLogoUrl` is null. */
  brandName: string;
}

export interface RenderedFooter {
  html: string;
  text: string;
}

export function renderBrandFooter(input: RenderBrandFooterInput): RenderedFooter {
  return {
    html: renderHtml(input),
    text: renderText(input),
  };
}

// ── HTML render ──────────────────────────────────────────────────────────────

function renderHtml(input: RenderBrandFooterInput): string {
  const blocks: string[] = [];

  blocks.push(`<hr style="border:none;border-top:1px solid #e2e2e2;margin:32px 0 24px 0;" />`);

  // ── Logo or brand-name fallback ────────────────────────────────────────────
  const logoUrl = nonBlank(input.brandLogoUrl);
  if (logoUrl) {
    blocks.push(
      `<div style="text-align:center;margin-bottom:8px;">` +
        `<img src="${escapeAttr(logoUrl)}" alt="${escapeAttr(input.brandName)}" style="max-width:160px;max-height:40px;height:auto;border:0;display:inline-block;" />` +
        `</div>`,
    );
  } else {
    blocks.push(
      `<div style="text-align:center;margin-bottom:8px;font-size:16px;font-weight:600;color:#1a1a1a;">` +
        escapeHtml(input.brandName) +
        `</div>`,
    );
  }

  // ── Tagline ────────────────────────────────────────────────────────────────
  const tagline = nonBlank(input.brandTagline);
  if (tagline) {
    blocks.push(
      `<div style="text-align:center;margin-bottom:16px;font-size:14px;color:#3a4a8c;font-weight:600;">` +
        escapeHtml(tagline) +
        `</div>`,
    );
  }

  // ── Social row ─────────────────────────────────────────────────────────────
  // V1 ships text labels (e.g. "Facebook · Instagram · X"). PNG icon
  // sprites at assets.vibefollow.com/footer-icons/{platform}.png are
  // tracked as a follow-up — text labels render correctly in every
  // client today and avoid an asset-hosting dependency to ship the
  // VibeSEO fix.
  const socialEntries = collectSocials(input.brandSocials);
  if (socialEntries.length > 0) {
    const linkSpans = socialEntries.map(
      ([platform, url]) =>
        `<a href="${escapeAttr(url)}" style="color:#666;text-decoration:none;font-size:13px;margin:0 8px;">${SOCIAL_LABEL[platform]}</a>`,
    );
    blocks.push(`<div style="text-align:center;margin-bottom:16px;">${linkSpans.join('')}</div>`);
  }

  // ── Mailing address ────────────────────────────────────────────────────────
  const address = nonBlank(input.mailingAddress);
  if (address) {
    blocks.push(
      `<div style="text-align:center;margin-bottom:12px;font-size:12px;color:#666;">` +
        escapeHtml(address) +
        `</div>`,
    );
  }

  // ── Recipient + unsubscribe (always rendered) ──────────────────────────────
  blocks.push(
    `<div style="text-align:center;font-size:12px;color:#888;line-height:1.5;">` +
      `This email was sent to ${escapeHtml(input.recipientEmail)}. ` +
      `<a href="${escapeAttr(input.unsubscribeUrl)}" style="color:#888;text-decoration:underline;">Unsubscribe</a>` +
      `</div>`,
  );

  return blocks.join('\n');
}

// ── Plain-text render ────────────────────────────────────────────────────────

function renderText(input: RenderBrandFooterInput): string {
  const lines: string[] = ['', '--'];

  const tagline = nonBlank(input.brandTagline);
  if (tagline) {
    lines.push(`${input.brandName} — ${tagline}`);
  } else {
    lines.push(input.brandName);
  }

  const socialEntries = collectSocials(input.brandSocials);
  if (socialEntries.length > 0) {
    lines.push('');
    for (const [platform, url] of socialEntries) {
      lines.push(`${SOCIAL_LABEL[platform]}: ${url}`);
    }
  }

  const address = nonBlank(input.mailingAddress);
  if (address) {
    lines.push('', address);
  }

  lines.push(
    '',
    `This email was sent to ${input.recipientEmail}.`,
    `Unsubscribe: ${input.unsubscribeUrl}`,
    '',
  );

  return lines.join('\n');
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function nonBlank(value: string | null | undefined): string | null {
  if (value == null) return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function collectSocials(socials: BrandSocials | null): Array<[keyof BrandSocials, string]> {
  if (socials == null) return [];
  const out: Array<[keyof BrandSocials, string]> = [];
  for (const platform of SOCIAL_ORDER) {
    const url = nonBlank(socials[platform]);
    if (url) out.push([platform, url]);
  }
  return out;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(s: string): string {
  // Slightly tighter than escapeHtml — used inside double-quoted
  // attributes so we mainly need to neutralise " and &.
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}
