import { describe, it, expect } from 'vitest';
import { injectPreviewOverlayCss, previewOverlayCss } from './preview-overlay-styles';

describe('previewOverlayCss', () => {
  it('emits a ::before rule for every supported role', () => {
    const css = previewOverlayCss();
    const expected = [
      'role-eyebrow',
      'role-title',
      'role-standfirst',
      'role-hero',
      'role-greeting',
      'role-body',
      'role-pull-quote',
      'role-cta',
      'role-signature',
      'role-ps',
      'role-footer',
    ];
    for (const cls of expected) {
      expect(css).toContain(`.${cls}::before`);
    }
  });

  it('makes role-tagged elements position:relative so badges anchor correctly', () => {
    expect(previewOverlayCss()).toContain('position: relative !important');
  });

  it('badges are pointer-events:none (do not block iframe interaction)', () => {
    expect(previewOverlayCss()).toContain('pointer-events: none');
  });
});

describe('injectPreviewOverlayCss', () => {
  it('inserts the <style> block before </head> when present', () => {
    const html = '<html><head><meta charset="utf-8"></head><body>x</body></html>';
    const out = injectPreviewOverlayCss(html);
    const styleIdx = out.indexOf('<style>');
    const headCloseIdx = out.indexOf('</head>');
    expect(styleIdx).toBeGreaterThan(-1);
    expect(headCloseIdx).toBeGreaterThan(styleIdx);
  });

  it('prepends the <style> block when no </head> is present', () => {
    const html = '<body>x</body>';
    const out = injectPreviewOverlayCss(html);
    expect(out.startsWith('<style>')).toBe(true);
  });
});
