/**
 * TemplatePatchPreview — side-by-side before/after iframe comparison for a
 * proposed template patch.
 *
 * Security: both iframes inherit sandbox="allow-same-origin" from
 * TemplatePreviewIframe — NO allow-scripts.
 *
 * Apply button: when the propose-tool response includes a
 * `confirmationToken`, the preview renders an "Apply" button that POSTs
 * the token to /chat/sessions/:id/confirm-execute, which consumes the
 * token and runs the linked apply action server-side. Eliminates the
 * "agent must interpret yes/да/поттверждаю" failure mode of the legacy
 * two-stage confirmation flow.
 */

import { useState } from 'react';
import { useParams } from 'react-router';
import { TemplatePreviewIframe } from './TemplatePreviewIframe';
import { confirmAndExecute } from '@/lib/chat-client';

/** Component-pipeline operation surfaced by the v2 chat preview tools. */
export type PatchOperation = 'set_slot' | 'set_style' | 'add' | 'remove';

const OPERATION_BADGE: Record<PatchOperation, string> = {
  set_slot: 'Edit text',
  set_style: 'Style',
  add: 'Add',
  remove: 'Remove',
};

type Props = {
  beforeHtml: string;
  afterHtml: string;
  /** Operation reported by the af_preview_* tool that produced this preview. */
  operation: PatchOperation;
  /** Optional human description (component type, slot name, etc.). */
  description?: string;
  confirmationToken?: string | null;
};

type ApplyState =
  | { kind: 'idle' }
  | { kind: 'applying' }
  | { kind: 'applied' }
  | { kind: 'error'; message: string };

/** Pull the active chat session id from the chat slide-over's URL fragment.
 *  The chat slide-over appends `?chat=<sessionId>` when open; if absent
 *  we fall back to localStorage. Apply still works as long as ONE of the
 *  two sources has the id. Both lookups are wrapped — jsdom test envs
 *  occasionally lack a full localStorage shim. */
function useSessionId(): string | null {
  const params = useParams<{ sessionId?: string }>();
  if (params.sessionId) return params.sessionId;
  if (typeof window === 'undefined') return null;
  try {
    const fromQuery = new URLSearchParams(window.location.search).get('chat');
    if (fromQuery) return fromQuery;
  } catch {
    // window.location unreadable in some test envs
  }
  try {
    return window.localStorage?.getItem?.('arm.activeChatSessionId') ?? null;
  } catch {
    return null;
  }
}

export function TemplatePatchPreview({
  beforeHtml,
  afterHtml,
  operation,
  description,
  confirmationToken,
}: Props) {
  const badge = OPERATION_BADGE[operation];
  const sessionId = useSessionId();
  const [applyState, setApplyState] = useState<ApplyState>({ kind: 'idle' });

  async function handleApply() {
    if (!confirmationToken || !sessionId) return;
    setApplyState({ kind: 'applying' });
    try {
      await confirmAndExecute(sessionId, confirmationToken);
      setApplyState({ kind: 'applied' });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'apply failed';
      setApplyState({ kind: 'error', message });
    }
  }

  return (
    <div
      style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}
      data-testid="template-patch-preview"
    >
      {/* Before pane */}
      <div>
        <div
          className="sticky top-0 z-10 px-3 py-1.5 bg-cream-warm border-b border-line text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft"
          aria-hidden="true"
        >
          Before
        </div>
        <TemplatePreviewIframe html={beforeHtml} title="Before refinement" showLabels />
      </div>

      {/* After pane */}
      <div>
        <div
          className="sticky top-0 z-10 px-3 py-1.5 bg-cream-warm border-b border-line text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft"
          aria-hidden="true"
        >
          After
        </div>
        <TemplatePreviewIframe html={afterHtml} title="After refinement" showLabels />
      </div>

      {/* Rationale + apply footer */}
      <div
        className="flex items-center gap-2 px-3 py-2 bg-cream-warm border-t border-line text-[12px] text-charcoal"
        data-testid="patch-rationale"
      >
        <span className="flex-1">
          {description ? <em>{description}</em> : 'Pending change'}{' '}
          <span
            className="inline-block px-2 py-0.5 rounded-full bg-charcoal/10 font-mono text-[10px] text-charcoal ml-1"
            data-testid="patch-badge"
          >
            {badge}
          </span>
        </span>

        {confirmationToken && sessionId && (
          <>
            {applyState.kind === 'applied' ? (
              <span
                className="font-mono text-[11px] text-teal-deep"
                role="status"
                aria-live="polite"
              >
                ✓ Applied
              </span>
            ) : applyState.kind === 'error' ? (
              <span className="font-mono text-[11px] text-rust" role="alert">
                {applyState.message}
              </span>
            ) : (
              <button
                type="button"
                onClick={() => {
                  void handleApply();
                }}
                disabled={applyState.kind === 'applying'}
                className="rounded-pill bg-charcoal text-cream px-3 py-1 text-[11px] font-medium font-sans hover:bg-charcoal/85 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                aria-label="Apply this change"
              >
                {applyState.kind === 'applying' ? 'Applying…' : 'Apply'}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
