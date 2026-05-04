import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { TemplatePreviewIframe } from './TemplatePreviewIframe';

describe('TemplatePreviewIframe', () => {
  it('sets srcDoc to the html prop', () => {
    const html = '<html><body><p>Hello</p></body></html>';
    const { container } = render(<TemplatePreviewIframe html={html} />);
    const iframe = container.querySelector('iframe');
    expect(iframe).not.toBeNull();
    expect(iframe?.getAttribute('srcdoc')).toBe(html);
  });

  it('has a sandbox attribute present', () => {
    const { container } = render(<TemplatePreviewIframe html="<p>test</p>" />);
    const iframe = container.querySelector('iframe');
    expect(iframe?.getAttribute('sandbox')).toBeTruthy();
  });

  it('does NOT include allow-scripts in the sandbox attribute', () => {
    const { container } = render(<TemplatePreviewIframe html="<p>test</p>" />);
    const iframe = container.querySelector('iframe');
    const sandbox = iframe?.getAttribute('sandbox') ?? '';
    expect(sandbox).not.toContain('allow-scripts');
  });

  it('sets the title and aria-label to the provided title prop', () => {
    const { container } = render(<TemplatePreviewIframe html="<p>x</p>" title="My Template" />);
    const iframe = container.querySelector('iframe');
    expect(iframe?.getAttribute('title')).toBe('My Template');
    expect(iframe?.getAttribute('aria-label')).toBe('My Template');
  });

  it('falls back to "Template preview" when no title is provided', () => {
    const { container } = render(<TemplatePreviewIframe html="<p>x</p>" />);
    const iframe = container.querySelector('iframe');
    expect(iframe?.getAttribute('title')).toBe('Template preview');
    expect(iframe?.getAttribute('aria-label')).toBe('Template preview');
  });
});
