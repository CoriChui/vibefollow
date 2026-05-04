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
  phrase: 'warmer',
  patchKind: 'brand_patch' as const,
  slotFillUsed: false,
};

describe('TemplatePatchPreview', () => {
  it('renders two iframes', () => {
    const { container } = render(<TemplatePatchPreview {...baseProps} />);
    const iframes = container.querySelectorAll('iframe');
    expect(iframes).toHaveLength(2);
  });

  it('each iframe has the correct srcDoc', () => {
    const { container } = render(<TemplatePatchPreview {...baseProps} />);
    const iframes = container.querySelectorAll('iframe');
    expect(iframes[0].getAttribute('srcdoc')).toBe(BEFORE_HTML);
    expect(iframes[1].getAttribute('srcdoc')).toBe(AFTER_HTML);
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

  it('slot_patch + slotFillUsed:true renders "Slot-fill" badge', () => {
    render(<TemplatePatchPreview {...baseProps} patchKind="slot_patch" slotFillUsed={true} />);
    expect(screen.getByTestId('patch-badge').textContent).toBe('Slot-fill');
  });

  it('brand_patch + slotFillUsed:false renders "Token-only" badge', () => {
    render(<TemplatePatchPreview {...baseProps} patchKind="brand_patch" slotFillUsed={false} />);
    expect(screen.getByTestId('patch-badge').textContent).toBe('Token-only');
  });

  it('skeleton_swap + slotFillUsed:false renders "Token-only" badge', () => {
    render(<TemplatePatchPreview {...baseProps} patchKind="skeleton_swap" slotFillUsed={false} />);
    expect(screen.getByTestId('patch-badge').textContent).toBe('Token-only');
  });

  it('renders the rationale phrase', () => {
    render(<TemplatePatchPreview {...baseProps} phrase="more minimal" />);
    const rationale = screen.getByTestId('patch-rationale');
    expect(rationale.textContent).toContain('more minimal');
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
