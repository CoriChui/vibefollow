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

  it('does NOT inject the overlay stylesheet by default', () => {
    const html = '<html><head><meta charset="utf-8"></head><body><p>x</p></body></html>';
    const { container } = render(<TemplatePreviewIframe html={html} />);
    const iframe = container.querySelector('iframe');
    expect(iframe?.getAttribute('srcdoc')).toBe(html);
    expect(iframe?.getAttribute('srcdoc')).not.toContain('role-greeting');
  });

  it('injects the overlay stylesheet when showLabels is true', () => {
    const html = '<html><head><meta charset="utf-8"></head><body><p>x</p></body></html>';
    const { container } = render(<TemplatePreviewIframe html={html} showLabels />);
    const iframe = container.querySelector('iframe');
    const srcDoc = iframe?.getAttribute('srcdoc') ?? '';
    expect(srcDoc).toContain('<style>');
    expect(srcDoc).toContain('role-greeting');
    expect(srcDoc).toContain('content: "Greeting"');
  });

  it('keeps sandbox script-free even with showLabels (CSS-only overlay)', () => {
    const { container } = render(<TemplatePreviewIframe html="<p>x</p>" showLabels />);
    const iframe = container.querySelector('iframe');
    const sandbox = iframe?.getAttribute('sandbox') ?? '';
    expect(sandbox).toBe('allow-same-origin');
    expect(sandbox).not.toContain('allow-scripts');
  });
});
