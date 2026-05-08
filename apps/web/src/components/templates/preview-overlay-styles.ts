/**
 * CSS overlay for component previews — when injected into a
 * `TemplatePreviewIframe`'s srcDoc head, every `role-X`-tagged element
 * gets a small corner badge identifying its component type. Pure CSS
 * (no JS, no postMessage), so the iframe sandbox stays at
 * `allow-same-origin` with no `allow-scripts`.
 *
 * The badge uses ::before with absolute positioning anchored to the
 * role-tagged element. MJML's `<td class="role-X">` wrappers accept
 * `position: relative` in modern browsers — Outlook ignores it, but
 * preview iframes never render in Outlook so that's fine.
 *
 * Pointer-events: none on the badge means the overlay never blocks
 * iframe interaction; founders can still scroll, copy text, etc.
 */

const ROLE_LABELS: Record<string, string> = {
  'role-eyebrow': 'Eyebrow',
  'role-title': 'Title',
  'role-standfirst': 'Standfirst',
  'role-hero': 'Hero',
  'role-greeting': 'Greeting',
  'role-body': 'Body',
  'role-pull-quote': 'Pull-quote',
  'role-cta': 'CTA',
  'role-signature': 'Signature',
  'role-ps': 'PS',
  'role-footer': 'Footer',
};

/** Returns a `<style>`-ready CSS string for component-overlay labels. */
export function previewOverlayCss(): string {
  const ruleBlocks: string[] = [];

  // Shared base rule applied to every role-tagged element. We force
  // `position: relative` so the ::before badge anchors correctly, AND
  // reserve top padding so the badge floats inside the new whitespace
  // instead of overlapping the element's content. The reserved space
  // (24px) is enough for one row of the 9px-font badge plus breathing
  // room around it.
  ruleBlocks.push(
    `[class*=" role-"], [class^="role-"] { position: relative !important; padding-top: 24px !important; }`,
  );

  // Per-role badge content. Anchored to the top of the reserved padding
  // space (top: 4px) — sits cleanly above the element's actual content
  // without overlapping it.
  for (const [cls, label] of Object.entries(ROLE_LABELS)) {
    ruleBlocks.push(
      [
        `.${cls}::before {`,
        `  content: "${label}";`,
        '  position: absolute;',
        '  top: 4px;',
        '  left: 8px;',
        '  z-index: 99999;',
        '  background: #1F2937;',
        '  color: #FAFAFA;',
        '  font-family: ui-monospace, Menlo, monospace;',
        '  font-size: 9px;',
        '  font-weight: 600;',
        '  letter-spacing: 0.04em;',
        '  text-transform: uppercase;',
        '  padding: 2px 6px;',
        '  border-radius: 4px;',
        '  pointer-events: none;',
        '  line-height: 1.4;',
        '  box-shadow: 0 1px 2px rgba(0,0,0,0.15);',
        '}',
      ].join('\n'),
    );
  }

  // Hover outline so the founder can see the bounds of each block clearly.
  ruleBlocks.push(
    `[class*=" role-"]:hover, [class^="role-"]:hover { outline: 1px dashed #FF5722; outline-offset: 2px; }`,
  );

  return ruleBlocks.join('\n');
}

/**
 * Inject the overlay CSS into a rendered email HTML string. Looks for
 * a `</head>` close tag and inserts a `<style>` block before it. If no
 * `</head>` is present (some MJML output paths skip it), prepends the
 * style at the start of the document — browsers tolerate that.
 */
export function injectPreviewOverlayCss(html: string): string {
  const styleTag = `<style>\n${previewOverlayCss()}\n</style>`;
  if (html.includes('</head>')) {
    return html.replace('</head>', `${styleTag}\n</head>`);
  }
  return `${styleTag}\n${html}`;
}
