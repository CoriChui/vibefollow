import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen } from '@testing-library/react';
import { TemplatePatchPreview } from './TemplatePatchPreview';

const BEFORE_HTML = '<html><body><p style="color:red">Before</p></body></html>';
const AFTER_HTML = '<html><body><p style="color:blue">After</p></body></html>';

const baseProps = {
  beforeHtml: BEFORE_HTML,
  afterHtml: AFTER_HTML,
  operation: 'set_slot' as const,
};

describe('TemplatePatchPreview', () => {
  it('renders two iframes', () => {
    const { container } = render(<TemplatePatchPreview {...baseProps} />);
    const iframes = container.querySelectorAll('iframe');
    expect(iframes).toHaveLength(2);
  });

  it('each iframe srcdoc contains the corresponding html (overlay css prepended)', () => {
    const { container } = render(<TemplatePatchPreview {...baseProps} />);
    const iframes = container.querySelectorAll('iframe');
    expect(iframes[0].getAttribute('srcdoc')).toContain(BEFORE_HTML);
    expect(iframes[1].getAttribute('srcdoc')).toContain(AFTER_HTML);
  });

  it('both iframes have sandbox="allow-same-origin" (no allow-scripts)', () => {
    const { container } = render(<TemplatePatchPreview {...baseProps} />);
    const iframes = container.querySelectorAll('iframe');
    for (const iframe of iframes) {
      const sandbox = iframe.getAttribute('sandbox') ?? '';
      expect(sandbox).toBe('allow-same-origin');
      expect(sandbox).not.toContain('allow-scripts');
    }
  });

  it('renders the operation badge: set_slot → "Edit text"', () => {
    render(<TemplatePatchPreview {...baseProps} operation="set_slot" />);
    expect(screen.getByTestId('patch-badge').textContent).toBe('Edit text');
  });

  it('renders the operation badge: set_style → "Style"', () => {
    render(<TemplatePatchPreview {...baseProps} operation="set_style" />);
    expect(screen.getByTestId('patch-badge').textContent).toBe('Style');
  });

  it('renders the operation badge: add → "Add"', () => {
    render(<TemplatePatchPreview {...baseProps} operation="add" />);
    expect(screen.getByTestId('patch-badge').textContent).toBe('Add');
  });

  it('renders the operation badge: remove → "Remove"', () => {
    render(<TemplatePatchPreview {...baseProps} operation="remove" />);
    expect(screen.getByTestId('patch-badge').textContent).toBe('Remove');
  });

  it('renders the optional description in the rationale row', () => {
    render(<TemplatePatchPreview {...baseProps} description="Update component greeting" />);
    const rationale = screen.getByTestId('patch-rationale');
    expect(rationale.textContent).toContain('Update component greeting');
  });

  it('falls back to a "Pending change" label when no description is given', () => {
    render(<TemplatePatchPreview {...baseProps} />);
    const rationale = screen.getByTestId('patch-rationale');
    expect(rationale.textContent).toContain('Pending change');
  });

  it('iframes have descriptive titles', () => {
    const { container } = render(<TemplatePatchPreview {...baseProps} />);
    const iframes = container.querySelectorAll('iframe');
    expect(iframes[0].getAttribute('title')).toBe('Before refinement');
    expect(iframes[1].getAttribute('title')).toBe('After refinement');
  });

  it('does NOT use dangerouslySetInnerHTML', () => {
    const source = readFileSync(resolve(__dirname, './TemplatePatchPreview.tsx'), 'utf-8');
    expect(source).not.toContain('dangerouslySetInnerHTML');
  });
});
