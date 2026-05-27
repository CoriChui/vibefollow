/**
 * MJML composer — assembles a Composition into a fully-resolved MJML
 * string ready for mjml2html.
 *
 * Pipeline:
 *   compose(composition, tokens, footer) → mjmlString
 *   then mjml2html(mjmlString) → final HTML
 *
 * Why values are inlined (vs. left as Mustache):
 *   The component model owns slot data on each component instance, so
 *   there is no separate slot map for Mustache to substitute. The brand
 *   tokens are the only "shared" values, and inlining them at compose
 *   time keeps the MJML self-contained — no second-stage rendering, no
 *   stale-token bugs when the brand profile updates between compose and
 *   compile, and tests can snapshot a single deterministic string.
 *
 * Why one file:
 *   The fourteen component fragments are short (10–40 lines each), share
 *   the same escape/util helpers, and need to be read together when
 *   tuning Outlook + dark-mode behaviour. Splitting per-component would
 *   add navigation cost without separating concerns.
 */

import { Injectable } from '@nestjs/common';
import mjml2html from 'mjml';
import type { DesignTokens } from '../vibe-translations.js';
import { TemplateCompileError } from '../template-compile-error.js';
import { canonicalOrderForVibe } from './registry.js';
import { applyComponentStyleOverrides } from './style-overrides-applier.js';
import { renderBrandFooter, type BrandSocials } from '../../email-sending/render-brand-footer.js';
import type {
  BodyComponent,
  BodyWithDropCapComponent,
  BulletListComponent,
  Component,
  Composition,
  CtaComponent,
  EyebrowComponent,
  FooterComponent,
  GreetingComponent,
  HeroComponent,
  PsComponent,
  PullQuoteComponent,
  SignatureComponent,
  StandfirstComponent,
  TitleComponent,
  Vibe,
} from './types.js';

// ── Footer auto-data ──────────────────────────────────────────────────────────

/**
 * Project-level data injected into the Footer component at compose time.
 * The component itself owns no slots; the footer is always present and
 * always rendered with these fields (RFC 8058 + CAN-SPAM).
 *
 * `postalAddress` is optional because not every project has one captured
 * during onboarding yet — the composer omits the line when empty. CAN-SPAM
 * compliance is a deployment-time concern; once the project setting lands,
 * the resolver populates the field automatically.
 */
export interface FooterData {
  brandName: string;
  /**
   * Postal address rendered for CAN-SPAM compliance. Legacy callers may
   * have populated this directly; new callers populate it via the
   * `Setting.mailingAddress` field below, which takes precedence when
   * both are provided.
   */
  postalAddress?: string;
  unsubscribeUrl: string;
  /** Optional avatar URL (public GET on the API). Rendered as a circular 60×60
   *  image centered above the brand line. Omitted when undefined. */
  avatarUrl?: string;
  /**
   * When set, the MJML composer routes the entire footer block through
   * `renderBrandFooter` (the same helper the legacy renderer uses), so
   * both render paths produce equivalent visual output. When unset, the
   * composer falls back to the minimal MJML footer for backwards compat
   * with old callers that only pass brandName + unsubscribeUrl. The
   * recipient email is required for the "This email was sent to {…}"
   * row; when absent, the brand-footer path is skipped.
   */
  recipientEmail?: string;
  /** See Setting.brandLogoUrl — null/undefined drops the logo block. */
  brandLogoUrl?: string | null;
  /** See Setting.brandTagline — null/undefined drops the tagline block. */
  brandTagline?: string | null;
  /** See Setting.brandSocials — null/undefined drops the social row. */
  brandSocials?: BrandSocials | null;
  /** Founder mailing address from Setting.mailingAddress. Takes precedence
   *  over the legacy `postalAddress` field when both are provided. */
  mailingAddress?: string | null;
}

// ── Public API ────────────────────────────────────────────────────────────────

export interface ComponentRenderResult {
  html: string;
  text: string;
}

@Injectable()
export class ComponentComposerService {
  /** Compose to MJML only. Useful for tests + introspection. */
  compose(composition: Composition, tokens: DesignTokens, footer?: FooterData): string {
    return composeMjml(composition, tokens, footer);
  }

  /**
   * Compose AND compile to email-ready HTML + plain-text fallback.
   * Throws TemplateCompileError synchronously before any DB transaction
   * — same FAIL-CLOSED contract as the legacy MjmlCompilerService so
   * SendOrchestrator's transactional ordering carries over unchanged.
   *
   * `footer` is optional: when omitted (preview, test send, transition
   * state where EmailRendererService still owns footer rendering), the
   * Footer component is skipped entirely and the upstream renderer
   * appends its own. When supplied, the Footer component renders
   * inline and the upstream renderer should NOT append a second one.
   */
  render(
    composition: Composition,
    tokens: DesignTokens,
    footer?: FooterData,
  ): ComponentRenderResult {
    const mjml = composeMjml(composition, tokens, footer);
    let result: ReturnType<typeof mjml2html>;
    try {
      result = mjml2html(mjml, {
        validationLevel: 'strict',
        minify: false,
        keepComments: false,
        fonts: {},
      });
    } catch (err) {
      throw new TemplateCompileError('mjml_validation_failed', {
        errors: [{ message: String(err) }],
      });
    }
    if (result.errors && result.errors.length > 0) {
      throw new TemplateCompileError('mjml_validation_failed', { errors: result.errors });
    }
    // Apply per-component style overrides last — they take precedence over
    // both the composer's baseline MJML attributes AND the inner element's
    // mjml2html-generated inline style.
    const html = applyComponentStyleOverrides(result.html, composition);
    return { html, text: stripHtmlToText(html) };
  }
}

function stripHtmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<\/tr>/gi, '\n')
    .replace(/<\/td>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Pure function form, exported for unit tests. */
export function composeMjml(
  composition: Composition,
  tokens: DesignTokens,
  footer?: FooterData,
): string {
  const { vibe, components } = composition;
  const ordered = orderComponentsCanonically(components, vibe);
  const preheader = ordered.find((c) => c.type === 'preheader')?.text;

  const head = renderHead(vibe, tokens, preheader ?? '');
  const body = ordered
    .filter((c) => c.type !== 'preheader') // preheader lives in <mj-head> only
    // Skip Footer when no FooterData was supplied — caller (EmailRendererService)
    // is still responsible for appending the footer in that case.
    .filter((c) => footer !== undefined || c.type !== 'footer')
    .map((c) => renderComponent(c, vibe, tokens, footer))
    .filter((s) => s.length > 0)
    .join('\n');

  return [
    '<mjml>',
    head,
    `  <mj-body background-color="${esc(bodyBackground(vibe, tokens))}">`,
    body,
    '  </mj-body>',
    '</mjml>',
    '',
  ].join('\n');
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Escape & < > " ' for safe inlining into HTML/MJML attribute and text content.
 *
 * Null-safe by design: several renderers chain optional design tokens with
 * fallbacks (e.g. `tokens.secondary_soft ?? tokens.secondary`), and if both
 * are missing the result is undefined. Without this guard, the chain crashes
 * the entire compose with a confusing "Cannot read properties of undefined
 * (reading 'replace')". Returning '' on missing input lets the renderer emit
 * an empty attribute value — degrades gracefully and keeps the MJML valid.
 */
function esc(s: string | null | undefined): string {
  if (s == null) return '';
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Sort components into the vibe's canonical order. Founders cannot
 * reorder, but during construction the array may arrive out of order
 * (e.g., via add-component-at-end ops). The validator catches order
 * mismatches as errors; the composer self-corrects so a legal-but-
 * unsorted array still composes correctly.
 */
function orderComponentsCanonically(components: Component[], vibe: Vibe): Component[] {
  const order = canonicalOrderForVibe(vibe);
  const indexOf = (t: Component['type']): number => {
    const i = order.indexOf(t);
    return i === -1 ? Number.POSITIVE_INFINITY : i;
  };
  return [...components].sort((a, b) => indexOf(a.type) - indexOf(b.type));
}

function bodyBackground(vibe: Vibe, tokens: DesignTokens): string {
  // Branded-card sits on a tinted neutral; other vibes sit on the brand bg.
  if (vibe === 'branded-card') return tokens.neutral || '#F3F4F6';
  return tokens.bg || '#FFFFFF';
}

// ── Head ──────────────────────────────────────────────────────────────────────

function renderHead(vibe: Vibe, tokens: DesignTokens, preheader: string): string {
  const fontBody = tokens.font_body || 'system-ui, sans-serif';
  const accent = tokens.accent || tokens.primary || '#1F2937';

  // Per-vibe dark-mode + supporting CSS. Kept terse; per-component inline
  // styles do the heavy lifting so dark-mode coverage stays declarative.
  const vibeStyle = renderVibeStyle(vibe, tokens);

  return [
    '  <mj-head>',
    `    <mj-preview>${esc(preheader)}</mj-preview>`,
    '    <!--[if mso]><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml><![endif]-->',
    '    <mj-attributes>',
    `      <mj-all font-family="${esc(fontBody)}, system-ui, -apple-system, sans-serif" />`,
    `      <mj-text color="${esc(tokens.text)}" font-size="16px" line-height="1.6" />`,
    `      <mj-button background-color="${esc(tokens.primary)}" color="#FFFFFF" font-weight="600" border-radius="4px" />`,
    '    </mj-attributes>',
    '    <mj-style>',
    `      a { color: ${esc(accent)}; text-decoration: underline; }`,
    '      a:hover { opacity: 0.85; }',
    vibeStyle,
    '    </mj-style>',
    '  </mj-head>',
  ]
    .filter((l) => l.length > 0)
    .join('\n');
}

function renderVibeStyle(vibe: Vibe, _tokens: DesignTokens): string {
  switch (vibe) {
    case 'editorial':
      return [
        '      .kicker { font-family: ui-monospace, Menlo, monospace; font-size: 11px; letter-spacing: 0.18em; text-transform: uppercase; }',
        '      .standfirst { font-style: italic; font-size: 18px; line-height: 1.55; }',
        '      .dropcap { float: left; font-family: Charter, Georgia, serif; font-size: 56px; line-height: 0.85; font-weight: 700; padding: 6px 10px 0 0; }',
        '      .pull-quote { font-style: italic; font-size: 22px; line-height: 1.5; }',
        '      @media (prefers-color-scheme: dark) { .editorial-text { color: #F9FAFB !important; } }',
      ].join('\n');
    case 'branded-card':
      return [
        '      @media (prefers-color-scheme: dark) {',
        '        .card-section { background-color: #1F2937 !important; }',
        '        .card-text { color: #F9FAFB !important; }',
        '      }',
      ].join('\n');
    case 'minimal':
    case 'plain':
      return '';
  }
}

// ── Per-component renderers ──────────────────────────────────────────────────

function renderComponent(
  c: Component,
  vibe: Vibe,
  tokens: DesignTokens,
  footer?: FooterData,
): string {
  switch (c.type) {
    case 'preheader':
      return ''; // Rendered into <mj-head>, not body.
    case 'eyebrow':
      return renderEyebrow(c, vibe, tokens);
    case 'title':
      return renderTitle(c, vibe, tokens);
    case 'standfirst':
      return renderStandfirst(c, tokens);
    case 'hero':
      return renderHero(c, tokens);
    case 'greeting':
      return renderGreeting(c, vibe, tokens);
    case 'body':
      return renderBody(c, vibe, tokens);
    case 'body_with_drop_cap':
      return renderBodyWithDropCap(c, tokens);
    case 'bullet_list':
      return renderBulletList(c, tokens);
    case 'pull_quote':
      return renderPullQuote(c, tokens);
    case 'cta':
      return renderCta(c, vibe, tokens);
    case 'signature':
      return renderSignature(c, vibe, tokens);
    case 'ps':
      return renderPs(c, tokens);
    case 'footer':
      // Already filtered out at compose time when footer is undefined;
      // the `footer!` here is safe but TS needs the assertion.
      return footer ? renderFooter(c, vibe, tokens, footer) : '';
  }
}

// Eyebrow — small ID line at top. Variant determines visual treatment.
function renderEyebrow(c: EyebrowComponent, vibe: Vibe, tokens: DesignTokens): string {
  const padding =
    vibe === 'branded-card'
      ? '24px 32px'
      : vibe === 'editorial'
        ? '32px 48px 0 48px'
        : '24px 0 0 0';

  if (c.variant === 'logo' && c.logoUrl) {
    return [
      `    <mj-section background-color="${esc(tokens.bg)}" padding="${padding}" css-class="role-eyebrow c-${esc(c.id)}">`,
      '      <mj-column>',
      `        <mj-image src="${esc(c.logoUrl)}" alt="${esc(c.logoAlt ?? '')}" width="120px" align="left" padding="0" />`,
      '      </mj-column>',
      '    </mj-section>',
    ].join('\n');
  }
  if (c.variant === 'brand_name' && c.brandName) {
    return [
      `    <mj-section background-color="${esc(tokens.bg)}" padding="${padding}" css-class="role-eyebrow c-${esc(c.id)}">`,
      '      <mj-column>',
      `        <mj-text font-family="${esc(tokens.font_heading)}, Georgia, serif" font-size="20px" font-weight="700" color="${esc(tokens.text)}" padding="0">${esc(c.brandName)}</mj-text>`,
      '      </mj-column>',
      '    </mj-section>',
    ].join('\n');
  }
  // label variant (default)
  const label = c.label ?? '';
  return [
    `    <mj-section background-color="${esc(tokens.bg)}" padding="${padding}" css-class="role-eyebrow c-${esc(c.id)}">`,
    '      <mj-column>',
    `        <mj-text css-class="kicker editorial-text" color="${esc(tokens.secondary_soft ?? tokens.secondary)}" font-family="ui-monospace, Menlo, monospace" font-size="11px" line-height="1.2" padding="0">${esc(label)}</mj-text>`,
    '      </mj-column>',
    '    </mj-section>',
  ].join('\n');
}

function renderTitle(c: TitleComponent, vibe: Vibe, tokens: DesignTokens): string {
  const fontSize = vibe === 'editorial' ? '32px' : vibe === 'branded-card' ? '24px' : '20px';
  const padding =
    vibe === 'editorial'
      ? '6px 48px 0 48px'
      : vibe === 'branded-card'
        ? '12px 32px 0 32px'
        : '20px 0 0 0';
  return [
    `    <mj-section background-color="${esc(tokens.bg)}" padding="${padding}" css-class="role-title c-${esc(c.id)}">`,
    '      <mj-column>',
    `        <mj-text font-family="${esc(tokens.font_heading)}, Georgia, serif" font-size="${fontSize}" font-weight="700" line-height="1.2" color="${esc(tokens.text)}" padding="0">${esc(c.text)}</mj-text>`,
    '      </mj-column>',
    '    </mj-section>',
  ].join('\n');
}

function renderStandfirst(c: StandfirstComponent, tokens: DesignTokens): string {
  return [
    `    <mj-section background-color="${esc(tokens.bg)}" padding="20px 48px 0 48px" css-class="role-standfirst c-${esc(c.id)}">`,
    '      <mj-column>',
    `        <mj-text css-class="standfirst editorial-text" color="${esc(tokens.text)}" font-style="italic" font-size="18px" line-height="1.55" padding="0">${esc(c.text)}</mj-text>`,
    '      </mj-column>',
    '    </mj-section>',
  ].join('\n');
}

function renderHero(c: HeroComponent, tokens: DesignTokens): string {
  const imageMjml = c.linkUrl
    ? `<mj-image src="${esc(c.imageUrl)}" alt="${esc(c.alt)}" href="${esc(c.linkUrl)}" padding="0" />`
    : `<mj-image src="${esc(c.imageUrl)}" alt="${esc(c.alt)}" padding="0" />`;
  return [
    `    <mj-section background-color="${esc(tokens.bg)}" padding="0" css-class="role-hero c-${esc(c.id)}">`,
    '      <mj-column>',
    `        ${imageMjml}`,
    '      </mj-column>',
    '    </mj-section>',
  ].join('\n');
}

function renderGreeting(c: GreetingComponent, vibe: Vibe, tokens: DesignTokens): string {
  const padding =
    vibe === 'editorial'
      ? '44px 48px 4px 48px'
      : vibe === 'branded-card'
        ? '32px 32px 12px 32px'
        : '24px 0 8px 0';
  return [
    `    <mj-section background-color="${esc(tokens.bg)}" padding="${padding}" css-class="role-greeting c-${esc(c.id)}">`,
    '      <mj-column>',
    `        <mj-text font-size="16px" font-weight="600" color="${esc(tokens.text)}" padding="0">${esc(c.text)}</mj-text>`,
    '      </mj-column>',
    '    </mj-section>',
  ].join('\n');
}

function renderBody(c: BodyComponent, vibe: Vibe, tokens: DesignTokens): string {
  const padding = sectionPaddingForBody(vibe);
  const paragraphs = c.paragraphs
    .filter((p) => p.trim().length > 0)
    .map(
      (p) =>
        `        <mj-text color="${esc(tokens.text)}" font-size="16px" line-height="1.7" padding="0 0 12px 0">${esc(p)}</mj-text>`,
    )
    .join('\n');
  return [
    `    <mj-section background-color="${esc(tokens.bg)}" padding="${padding}" css-class="role-body c-${esc(c.id)}">`,
    '      <mj-column>',
    paragraphs,
    '      </mj-column>',
    '    </mj-section>',
  ].join('\n');
}

function renderBodyWithDropCap(c: BodyWithDropCapComponent, tokens: DesignTokens): string {
  if (c.paragraphs.length === 0) return '';
  const [lead, ...rest] = c.paragraphs;
  const firstChar = lead.charAt(0);
  const leadRest = lead.slice(1);
  const dropCapColor = esc(tokens.text);
  const leadHtml = `<span class="dropcap" style="float:left;font-family:Charter,Georgia,serif;font-size:56px;line-height:0.85;font-weight:700;color:${dropCapColor};padding:6px 10px 0 0;">${esc(firstChar)}</span>${esc(leadRest)}`;
  const leadMjml = `        <mj-text color="${esc(tokens.text)}" font-size="16px" line-height="1.8" padding="0 0 12px 0">${leadHtml}</mj-text>`;
  const restMjml = rest
    .filter((p) => p.trim().length > 0)
    .map(
      (p) =>
        `        <mj-text color="${esc(tokens.text)}" font-size="16px" line-height="1.7" padding="0 0 12px 0">${esc(p)}</mj-text>`,
    )
    .join('\n');
  return [
    `    <mj-section background-color="${esc(tokens.bg)}" padding="8px 48px" css-class="role-body c-${esc(c.id)}">`,
    '      <mj-column>',
    leadMjml,
    restMjml,
    '      </mj-column>',
    '    </mj-section>',
  ]
    .filter((l) => l.length > 0)
    .join('\n');
}

function renderBulletList(c: BulletListComponent, tokens: DesignTokens): string {
  const items = c.items
    .filter((i) => i.trim().length > 0)
    .map((i) => `<li style="margin:0 0 8px 0;">${esc(i)}</li>`)
    .join('');
  const listHtml = `<ul style="margin:0;padding:0 0 0 20px;color:${esc(tokens.text)};font-size:16px;line-height:1.7;">${items}</ul>`;
  const intro = c.intro
    ? `        <mj-text color="${esc(tokens.text)}" font-size="16px" line-height="1.7" padding="0 0 12px 0">${esc(c.intro)}</mj-text>\n`
    : '';
  return [
    `    <mj-section background-color="${esc(tokens.bg)}" padding="16px 32px" css-class="role-body card-section c-${esc(c.id)}">`,
    '      <mj-column>',
    `${intro}        <mj-text padding="0">${listHtml}</mj-text>`,
    '      </mj-column>',
    '    </mj-section>',
  ].join('\n');
}

function renderPullQuote(c: PullQuoteComponent, tokens: DesignTokens): string {
  const attribution = c.attribution
    ? `        <mj-text color="${esc(tokens.text)}" font-size="13px" font-style="italic" padding="8px 0 0 0">— ${esc(c.attribution)}</mj-text>\n`
    : '';
  return [
    `    <mj-section background-color="${esc(tokens.bg)}" padding="20px 48px 16px 48px" css-class="role-pull-quote c-${esc(c.id)}">`,
    '      <mj-column>',
    `        <mj-text css-class="pull-quote editorial-text" color="${esc(tokens.text)}" font-style="italic" font-size="22px" line-height="1.5" padding="0">${esc(c.quote)}</mj-text>`,
    `${attribution}      </mj-column>`,
    '    </mj-section>',
  ].join('\n');
}

function renderCta(c: CtaComponent, vibe: Vibe, tokens: DesignTokens): string {
  const padding =
    vibe === 'editorial' ? '32px 48px 8px 48px' : vibe === 'branded-card' ? '24px 32px' : '20px 0';

  if (c.variant === 'link') {
    // Plain vibe — render as inline text link, no button.
    return [
      `    <mj-section background-color="${esc(tokens.bg)}" padding="${padding}" css-class="role-cta c-${esc(c.id)}">`,
      '      <mj-column>',
      `        <mj-text color="${esc(tokens.text)}" font-size="16px" padding="0"><a href="${esc(c.url)}" style="color:${esc(tokens.primary)};font-weight:600;">${esc(c.label)}</a></mj-text>`,
      '      </mj-column>',
      '    </mj-section>',
    ].join('\n');
  }

  const secondary = c.secondaryLink
    ? `        <mj-text color="${esc(tokens.text)}" font-size="13px" align="left" padding="12px 0 0 0"><a href="${esc(c.secondaryLink.url)}" style="color:${esc(tokens.text)};">${esc(c.secondaryLink.label)}</a></mj-text>\n`
    : '';

  // `c-${id}` lives on the <mj-button> (not the section) so component-level
  // style overrides for a CTA paint the button itself. If we put `c-${id}`
  // on the section's css-class, the post-render applier's outer regex
  // matches the section's wide <td>, and the green wash visibly turns the
  // whole row green while the button's <a> stays the original color.
  // `role-cta` stays on the section so the in-iframe overlay label still
  // anchors to the section bounds.
  return [
    `    <mj-section background-color="${esc(tokens.bg)}" padding="${padding}" css-class="role-cta">`,
    '      <mj-column>',
    `        <mj-button href="${esc(c.url)}" align="center" font-family="${esc(tokens.font_body)}, Georgia, serif" font-size="14px" inner-padding="13px 28px" css-class="c-${esc(c.id)}">${esc(c.label)}</mj-button>`,
    secondary,
    '      </mj-column>',
    '    </mj-section>',
  ]
    .filter((l) => l.length > 0)
    .join('\n');
}

function renderSignature(c: SignatureComponent, vibe: Vibe, tokens: DesignTokens): string {
  const padding =
    vibe === 'editorial'
      ? '40px 48px 24px 48px'
      : vibe === 'branded-card'
        ? '24px 32px 32px 32px'
        : '20px 0 16px 0';
  const role = c.role
    ? `<br/><span style="color:${esc(tokens.text)};opacity:0.7;font-size:13px;">${esc(c.role)}</span>`
    : '';
  // Photo (when present) sits next to the name in a simple two-column layout.
  if (c.photoUrl) {
    return [
      `    <mj-section background-color="${esc(tokens.bg)}" padding="${padding}" css-class="role-signature c-${esc(c.id)}">`,
      '      <mj-column width="60px" vertical-align="middle">',
      `        <mj-image src="${esc(c.photoUrl)}" alt="" width="48px" border-radius="24px" padding="0" />`,
      '      </mj-column>',
      '      <mj-column vertical-align="middle">',
      `        <mj-text color="${esc(tokens.text)}" font-size="14px" padding="0">${esc(c.name)}${role}</mj-text>`,
      '      </mj-column>',
      '    </mj-section>',
    ].join('\n');
  }
  return [
    `    <mj-section background-color="${esc(tokens.bg)}" padding="${padding}" css-class="role-signature c-${esc(c.id)}">`,
    '      <mj-column>',
    `        <mj-text color="${esc(tokens.text)}" font-size="14px" padding="0">${esc(c.name)}${role}</mj-text>`,
    '      </mj-column>',
    '    </mj-section>',
  ].join('\n');
}

function renderPs(c: PsComponent, tokens: DesignTokens): string {
  return [
    `    <mj-section background-color="${esc(tokens.bg)}" padding="0 48px 24px 48px" css-class="role-ps c-${esc(c.id)}">`,
    '      <mj-column>',
    `        <mj-text color="${esc(tokens.text)}" font-size="14px" font-style="italic" padding="0">P.S. ${esc(c.text)}</mj-text>`,
    '      </mj-column>',
    '    </mj-section>',
  ].join('\n');
}

function renderFooter(
  c: FooterComponent,
  vibe: Vibe,
  tokens: DesignTokens,
  footer: FooterData,
): string {
  const bg = vibe === 'branded-card' ? tokens.neutral || '#F3F4F6' : tokens.bg;

  // When the caller passes recipientEmail (the marker for the unified
  // path), delegate the entire footer body to renderBrandFooter and wrap
  // its HTML in <mj-raw> so the MJML compiler emits it verbatim. Both
  // render paths (legacy EmailRendererService + v2 templates pipeline)
  // then produce equivalent footers from the same helper.
  if (footer.recipientEmail) {
    const { html } = renderBrandFooter({
      brandLogoUrl: footer.brandLogoUrl ?? null,
      brandTagline: footer.brandTagline ?? null,
      brandSocials: footer.brandSocials ?? null,
      mailingAddress: footer.mailingAddress ?? footer.postalAddress ?? null,
      recipientEmail: footer.recipientEmail,
      unsubscribeUrl: footer.unsubscribeUrl,
      brandName: footer.brandName,
    });
    return [
      `    <mj-section background-color="${esc(bg)}" padding="32px 48px" css-class="role-footer c-${esc(c.id)}">`,
      '      <mj-column>',
      // mj-raw passes content through verbatim into the compiled HTML —
      // exactly what we need so renderBrandFooter is the single source of
      // truth for the footer markup.
      '        <mj-raw>',
      html,
      '        </mj-raw>',
      '      </mj-column>',
      '    </mj-section>',
    ].join('\n');
  }

  // Legacy fallback: callers that only supply brandName + unsubscribeUrl
  // (+ optional postalAddress / avatarUrl) get the original minimal footer
  // so existing templates and tests don't regress.
  const addressLine = footer.postalAddress ? `          ${esc(footer.postalAddress)}<br/>` : '';
  const avatarBlock = footer.avatarUrl
    ? [
        `      <mj-column>`,
        // 60×60 circular avatar. border-radius:50% renders correctly in Gmail/Apple Mail
        // and degrades to a square (still recognizable) in Outlook desktop.
        `        <mj-image src="${esc(footer.avatarUrl)}" alt="${esc(footer.brandName)}" width="60px" height="60px" align="center" border-radius="50%" padding="0 0 12px 0" />`,
        `      </mj-column>`,
      ].join('\n')
    : '';
  const lines = [
    `    <mj-section background-color="${esc(bg)}" padding="32px 48px" css-class="role-footer c-${esc(c.id)}">`,
    avatarBlock,
    '      <mj-column>',
    `        <mj-text color="${esc(tokens.text)}" font-size="12px" line-height="1.5" align="center" padding="0">`,
    `          ${esc(footer.brandName)}<br/>`,
    addressLine,
    `          <a href="${esc(footer.unsubscribeUrl)}" style="color:${esc(tokens.text)};">Unsubscribe</a>`,
    '        </mj-text>',
    '      </mj-column>',
    '    </mj-section>',
  ];
  return lines.filter((l) => l.length > 0).join('\n');
}

function sectionPaddingForBody(vibe: Vibe): string {
  switch (vibe) {
    case 'editorial':
      return '8px 48px';
    case 'branded-card':
      return '8px 32px';
    case 'minimal':
    case 'plain':
      return '8px 0';
  }
}
