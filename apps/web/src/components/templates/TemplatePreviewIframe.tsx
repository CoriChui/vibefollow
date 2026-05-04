/**
 * TemplatePreviewIframe — renders MJML-compiled HTML in a sandboxed iframe.
 *
 * Security: sandbox="allow-same-origin" only — NO allow-scripts (defence-in-depth
 * even though MJML output has no inline scripts).
 */

type Props = {
  html: string;
  title?: string;
};

export function TemplatePreviewIframe({ html, title }: Props) {
  const label = title ?? 'Template preview';
  return (
    <iframe
      srcDoc={html}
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
