/**
 * TemplatePatchPreview — side-by-side before/after iframe comparison for a
 * proposed template patch.
 *
 * Security: both iframes inherit sandbox="allow-same-origin" from
 * TemplatePreviewIframe — NO allow-scripts.
 */

import { TemplatePreviewIframe } from './TemplatePreviewIframe';

export type PatchKind = 'brand_patch' | 'slot_patch' | 'skeleton_swap';

type Props = {
  beforeHtml: string;
  afterHtml: string;
  phrase: string;
  patchKind: PatchKind;
  slotFillUsed: boolean;
};

export function TemplatePatchPreview({
  beforeHtml,
  afterHtml,
  phrase,
  patchKind: _patchKind,
  slotFillUsed,
}: Props) {
  const badge = slotFillUsed ? 'Slot-fill' : 'Token-only';

  return (
    <div
      style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}
      data-testid="template-patch-preview"
    >
      {/* Before column */}
      <div>
        <div
          className="sticky top-0 z-10 px-3 py-1.5 bg-cream-warm border-b border-line text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft"
          aria-hidden="true"
        >
          Before
        </div>
        <TemplatePreviewIframe html={beforeHtml} title="Before refinement" />
      </div>

      {/* After column */}
      <div>
        <div
          className="sticky top-0 z-10 px-3 py-1.5 bg-cream-warm border-b border-line text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft"
          aria-hidden="true"
        >
          After
        </div>
        <TemplatePreviewIframe html={afterHtml} title="After refinement" />
      </div>

      {/* Rationale footer */}
      <div
        className="col-span-2 flex items-center gap-2 px-3 py-2 bg-cream-warm border-t border-line text-[12px] text-charcoal"
        data-testid="patch-rationale"
      >
        <span>
          Rationale: <em>{phrase}</em>
        </span>
        <span
          className="inline-block px-2 py-0.5 rounded-full bg-charcoal/10 font-mono text-[10px] text-charcoal"
          data-testid="patch-badge"
        >
          {badge}
        </span>
      </div>
    </div>
  );
}
