/**
 * TemplatePreviewIframe — renders MJML-compiled HTML in a sandboxed iframe.
 *
 * Security: sandbox="allow-same-origin" only — NO allow-scripts (defence-in-depth
 * even though MJML output has no inline scripts).
 *
 * `showLabels` (default: false): when true, injects a CSS-only overlay
 * that paints corner badges over each role-tagged component (Heading,
 * Body, CTA, …). Pure CSS via ::before, so the sandbox stays
 * script-free.
 */

import { useMemo } from 'react';
import { injectPreviewOverlayCss } from './preview-overlay-styles';

type Props = {
  html: string;
  title?: string;
  showLabels?: boolean;
};

export function TemplatePreviewIframe({ html, title, showLabels = false }: Props) {
  const label = title ?? 'Template preview';
  const srcDoc = useMemo(
    () => (showLabels ? injectPreviewOverlayCss(html) : html),
    [html, showLabels],
  );
  return (
    <iframe
      srcDoc={srcDoc}
      sandbox="allow-same-origin"
      title={label}
      aria-label={label}
      style={{
        width: '100%',
        height: '600px',
        border: '1px solid var(--border)',
        display: 'block',
      }}
    />
  );
}
