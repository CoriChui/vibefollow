/**
 * Component style-override applier — runs AFTER mjml2html and merges
 * each component's `styleOverrides` into the rendered element's inline
 * `style=""` attribute. Targets the `c-{uuid}` class the composer
 * embeds in `css-class` for every component (which MJML carries through
 * to the final HTML as a regular `class` token).
 *
 * Why post-render rather than at compose time:
 *   - MJML's strict validator rejects unknown attributes; baking style
 *     overrides into MJML attrs requires a per-property mapping
 *     (font-size→font-size attr, fontStyle→inline only, etc.) that's
 *     fragile to maintain.
 *   - The post-render path can target both the outer wrapper AND its
 *     inner styled element (mj-text emits a `<td class="...">` wrapping
 *     a `<div style="...">`) so typography fields like font-size land
 *     where they actually paint, not just on the outer cell.
 *
 * Why a regex parser, not cheerio/jsdom:
 *   - The HTML we're targeting is MJML's output, not arbitrary markup.
 *     Element shapes are predictable.
 *   - Avoids pulling in a DOM library for one focused edit pass.
 */

import type { Composition, ComponentStyleOverrides } from './types.js';

// ── CSS shorthand resolution ─────────────────────────────────────────────────
// Mirrors the maps in style-edit-patch.ts so the resolver behaves
// identically to what the legacy DSL produced. Once `style-edit-patch.ts`
// is deleted in #39, only this resolver remains.

const SPACING_PX: Record<string, string> = {
  '0': '0',
  xs: '8px',
  sm: '16px',
  md: '24px',
  lg: '32px',
  xl: '48px',
  '2xl': '64px',
};

const BORDER_WIDTH_PX: Record<string, string> = {
  none: '0',
  hairline: '1px',
  thin: '2px',
  medium: '3px',
};

const BORDER_RADIUS_PX: Record<string, string> = {
  none: '0',
  sm: '2px',
  md: '4px',
  lg: '8px',
};

/**
 * Resolve a structural overrides record into a CSS property→value map
 * suitable for inline `style=""` serialization. Unknown / missing
 * properties are silently dropped.
 */
function resolveOverridesToCss(o: ComponentStyleOverrides): Record<string, string> {
  const css: Record<string, string> = {};
  if (o.fontSize) css['font-size'] = o.fontSize;
  if (o.fontStyle) css['font-style'] = o.fontStyle;
  if (o.fontWeight) css['font-weight'] = o.fontWeight;
  if (o.color) css.color = o.color;
  if (o.lineHeight) css['line-height'] = o.lineHeight;
  if (o.textAlign) css['text-align'] = o.textAlign;
  if (o.textTransform) css['text-transform'] = o.textTransform;
  if (o.letterSpacing) css['letter-spacing'] = o.letterSpacing;

  // Padding — paddingX/paddingY shorthand expands to per-side values; explicit
  // per-side wins because we apply them last.
  if (o.paddingX) {
    css['padding-left'] = SPACING_PX[o.paddingX];
    css['padding-right'] = SPACING_PX[o.paddingX];
  }
  if (o.paddingY) {
    css['padding-top'] = SPACING_PX[o.paddingY];
    css['padding-bottom'] = SPACING_PX[o.paddingY];
  }
  if (o.paddingTop) css['padding-top'] = SPACING_PX[o.paddingTop];
  if (o.paddingRight) css['padding-right'] = SPACING_PX[o.paddingRight];
  if (o.paddingBottom) css['padding-bottom'] = SPACING_PX[o.paddingBottom];
  if (o.paddingLeft) css['padding-left'] = SPACING_PX[o.paddingLeft];

  if (o.borderTop) css['border-top-width'] = BORDER_WIDTH_PX[o.borderTop];
  if (o.borderRight) css['border-right-width'] = BORDER_WIDTH_PX[o.borderRight];
  if (o.borderBottom) css['border-bottom-width'] = BORDER_WIDTH_PX[o.borderBottom];
  if (o.borderLeft) css['border-left-width'] = BORDER_WIDTH_PX[o.borderLeft];
  if (o.borderColor) css['border-color'] = o.borderColor;
  if (o.borderStyle) css['border-style'] = o.borderStyle;
  if (o.borderRadius) css['border-radius'] = BORDER_RADIUS_PX[o.borderRadius];

  if (o.backgroundColor) css['background-color'] = o.backgroundColor;

  return css;
}

// ── Inline style parsing / serialization ─────────────────────────────────────

function parseInlineStyle(style: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const decl of style.split(';')) {
    const trimmed = decl.trim();
    if (!trimmed) continue;
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx <= 0) continue;
    const prop = trimmed.slice(0, colonIdx).trim().toLowerCase();
    const val = trimmed.slice(colonIdx + 1).trim();
    if (!prop || !val) continue;
    out[prop] = val;
  }
  return out;
}

function serializeInlineStyle(styles: Record<string, string>): string {
  return Object.entries(styles)
    .map(([k, v]) => `${k}:${v}`)
    .join(';');
}

// ── Element matchers ─────────────────────────────────────────────────────────
// `c-{uuid}` lives in the `class` attribute on the outer MJML wrapper element.
// Inner styled elements (the actual paint surface for mj-text/mj-button)
// follow the outer's opening tag. Multi-paragraph components like
// body_with_drop_cap and bullet_list emit several mj-text blocks per
// component, so we keep a generous window and patch every inner element.

const INNER_PATCH_WINDOW_DEFAULT = 2000;
const INNER_PATCH_WINDOW_MULTI = 8000;
const MULTI_INNER_TYPES: ReadonlySet<string> = new Set([
  'body',
  'body_with_drop_cap',
  'bullet_list',
]);

function buildOuterMatcher(componentId: string): RegExp {
  // Hex chars only — UUIDs match this set, escape regex metachars defensively.
  const escaped = componentId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(
    `(<[a-z][a-z0-9]*)((?:(?!class\\s*=)[^>])*)class\\s*=\\s*(["'])([^"']*\\bc-${escaped}\\b[^"']*)\\3((?:(?!style\\s*=)[^>])*)(?:style\\s*=\\s*(["'])([^"']*)\\6)?([^>]*)>`,
    'i',
  );
}

// Used both for single-element patching and (with the global flag) for
// patching every mj-text inside a multi-paragraph component.
const INNER_STYLED_ELEMENT_RX =
  /<(div|a|p|span|h[1-6]|strong|em)\b([^>]*?)\sstyle=(?:"([^"]*)"|'([^']*)')([^>]*)>/i;
const INNER_STYLED_ELEMENT_RX_GLOBAL =
  /<(div|a|p|span|h[1-6]|strong|em)\b([^>]*?)\sstyle=(?:"([^"]*)"|'([^']*)')([^>]*)>/gi;

function patchFirstInnerStyledElement(
  windowHtml: string,
  newStyles: Record<string, string>,
): string {
  const m = windowHtml.match(INNER_STYLED_ELEMENT_RX);
  if (!m) return windowHtml;
  const [full, tag, preStyleAttrs, dq, sq, postStyleAttrs] = m;
  const existing = dq ?? sq ?? '';
  const quote = dq !== undefined ? '"' : "'";
  const merged = { ...parseInlineStyle(existing), ...newStyles };
  const replacement = `<${tag}${preStyleAttrs} style=${quote}${serializeInlineStyle(merged)}${quote}${postStyleAttrs}>`;
  const idx = windowHtml.indexOf(full);
  return windowHtml.slice(0, idx) + replacement + windowHtml.slice(idx + full.length);
}

// For body / bullet_list / body_with_drop_cap we have to patch every
// inner styled element so e.g. fontSize: 22px applies to all paragraphs,
// not just the first one. Same merge semantics as the single-element
// path; existing inline styles are preserved and the override wins on
// conflicting keys.
function patchAllInnerStyledElements(
  windowHtml: string,
  newStyles: Record<string, string>,
): string {
  return windowHtml.replace(
    INNER_STYLED_ELEMENT_RX_GLOBAL,
    (_full, tag, preStyleAttrs, dq, sq, postStyleAttrs) => {
      const existing = (dq ?? sq ?? '') as string;
      const quote = dq !== undefined ? '"' : "'";
      const merged = { ...parseInlineStyle(existing), ...newStyles };
      return `<${tag}${preStyleAttrs} style=${quote}${serializeInlineStyle(merged)}${quote}${postStyleAttrs}>`;
    },
  );
}

// ── Public API ───────────────────────────────────────────────────────────────

/**
 * Apply every component's `styleOverrides` to the rendered HTML. Returns
 * the new HTML. Components with no overrides are skipped. Components
 * whose `c-{uuid}` class can't be found in the HTML are silently
 * skipped (e.g., conditionally-rendered Footer when caller omitted
 * FooterData).
 */
export function applyComponentStyleOverrides(html: string, composition: Composition): string {
  let current = html;
  for (const c of composition.components) {
    if (!c.styleOverrides) continue;
    const newCss = resolveOverridesToCss(c.styleOverrides);
    if (Object.keys(newCss).length === 0) continue;

    const outer = buildOuterMatcher(c.id);
    const m = outer.exec(current);
    if (!m) continue;

    const [
      fullMatch,
      tagOpen,
      preClassAttrs,
      classQuote,
      classValue,
      midAttrs,
      styleQuote,
      existingStyle,
      postAttrs,
    ] = m as unknown as [
      string,
      string,
      string,
      string,
      string,
      string,
      string | undefined,
      string | undefined,
      string,
    ];

    // For cta components the outer match is the column-wide wrapper td that
    // mjml emits around mj-button (where css-class lands by default). Painting
    // background-color on it produces a full-column band even though the
    // intent is to paint the small button rectangle. Skip the outer rewrite
    // for cta — the inner-element scan below still patches the actual <a>.
    const skipOuter = c.type === 'cta';
    const isMultiInner = MULTI_INNER_TYPES.has(c.type);
    const innerWindow = isMultiInner ? INNER_PATCH_WINDOW_MULTI : INNER_PATCH_WINDOW_DEFAULT;
    const innerPatcher = isMultiInner ? patchAllInnerStyledElements : patchFirstInnerStyledElement;

    const matchEnd = m.index + fullMatch.length;
    const windowEnd = Math.min(current.length, matchEnd + innerWindow);
    const window = current.slice(matchEnd, windowEnd);
    const patchedWindow = innerPatcher(window, newCss);

    if (!skipOuter) {
      const merged = { ...parseInlineStyle(existingStyle ?? ''), ...newCss };
      const serialized = serializeInlineStyle(merged);
      const quote = styleQuote ?? classQuote;

      const outerRewritten =
        existingStyle !== undefined
          ? `${tagOpen}${preClassAttrs}class=${classQuote}${classValue}${classQuote}${midAttrs}style=${quote}${serialized}${quote}${postAttrs ?? ''}>`
          : `${tagOpen}${preClassAttrs}class=${classQuote}${classValue}${classQuote}${midAttrs}${postAttrs ?? ''} style=${quote}${serialized}${quote}>`;

      current =
        current.slice(0, m.index) + outerRewritten + patchedWindow + current.slice(windowEnd);
    } else {
      current = current.slice(0, matchEnd) + patchedWindow + current.slice(windowEnd);
    }
  }
  return current;
}
