import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { cn } from '@/lib/utils';
import type { ToolCall } from '@/hooks/useChatStream';
import { TemplatePatchPreview, type PatchKind } from '@/components/templates/TemplatePatchPreview';

interface ToolCallCardProps {
  toolCall: ToolCall;
}

const STATUS_LABELS: Record<ToolCall['status'], string> = {
  pending: 'Pending',
  executing: 'Executing',
  done: 'Done',
  error: 'Error',
};

const STATUS_COLORS: Record<ToolCall['status'], string> = {
  pending: 'bg-line text-charcoal-soft',
  executing: 'bg-mustard/20 text-mustard',
  done: 'bg-teal/20 text-teal-deep',
  error: 'bg-rust/20 text-rust',
};

/** Extract a userId from tool call result if present */
function extractCitationLink(toolCall: ToolCall): string | null {
  if (!toolCall.result || typeof toolCall.result !== 'object') return null;
  const r = toolCall.result as Record<string, unknown>;
  if (typeof r.userId === 'string') return `/projects/users`;
  if (typeof r.replyId === 'string') return `/projects/replies/${r.replyId}`;
  return null;
}

// ── af_propose_template_patch result shapes ────────────────────────────────────

interface ProposePreviewResult {
  status: 'preview';
  beforeHtml: string;
  afterHtml: string;
  patchKind: PatchKind;
  slotFillUsed: boolean;
  phrase: string;
}

interface ProposeNeedsClarificationResult {
  status: 'needs_clarification';
  phrase: string;
}

type ProposeResult = ProposePreviewResult | ProposeNeedsClarificationResult;

function isProposeResult(v: unknown): v is ProposeResult {
  if (!v || typeof v !== 'object') return false;
  const r = v as Record<string, unknown>;
  return r.status === 'preview' || r.status === 'needs_clarification';
}

/**
 * Render the result body for af_propose_template_patch tool calls.
 * Returns null if the result doesn't match the expected shape.
 */
function renderProposePatchResult(result: unknown): ReactNode {
  if (!isProposeResult(result)) return null;

  if (result.status === 'needs_clarification') {
    return (
      <div
        className="rounded-[8px] bg-mustard/10 border border-mustard/30 px-3 py-2 text-[12px] text-charcoal"
        data-testid="needs-clarification-notice"
        role="status"
      >
        I&apos;m not sure how to apply &lsquo;
        <em>{result.phrase}</em>&rsquo; — try a phrase like &lsquo;warmer&rsquo;, &lsquo;more
        minimal&rsquo;, or &lsquo;shorter copy&rsquo;.
      </div>
    );
  }

  // status === 'preview'
  return (
    <TemplatePatchPreview
      beforeHtml={result.beforeHtml}
      afterHtml={result.afterHtml}
      phrase={result.phrase}
      patchKind={result.patchKind}
      slotFillUsed={result.slotFillUsed}
    />
  );
}

export function ToolCallCard({ toolCall }: ToolCallCardProps) {
  const [expanded, setExpanded] = useState(false);

  const citationLink = extractCitationLink(toolCall);

  return (
    <div
      className="rounded-[10px] border-[1.5px] border-line bg-cream-warm text-sm overflow-hidden"
      data-testid="tool-call-card"
    >
      {/* Header row */}
      <button
        type="button"
        className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-cream transition-colors"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        aria-label={`Tool call: ${toolCall.name}`}
      >
        {/* Expand/collapse chevron */}
        <span className="text-[10px] text-charcoal-soft shrink-0" aria-hidden="true">
          {expanded ? '▾' : '▸'}
        </span>

        {/* Tool name */}
        <span className="font-mono text-[12px] text-charcoal flex-1 truncate">{toolCall.name}</span>

        {/* Row count badge */}
        {toolCall.rowCount != null && (
          <span
            className="font-mono text-[10px] bg-charcoal/10 text-charcoal px-1.5 py-0.5 rounded-full shrink-0"
            aria-label={`${toolCall.rowCount} rows`}
          >
            {toolCall.rowCount}
          </span>
        )}

        {/* Status pill */}
        <span
          className={cn(
            'text-[10px] font-mono px-1.5 py-0.5 rounded-full shrink-0',
            STATUS_COLORS[toolCall.status],
          )}
          aria-label={`Status: ${STATUS_LABELS[toolCall.status]}`}
        >
          {STATUS_LABELS[toolCall.status]}
        </span>
      </button>

      {/* Expanded body */}
      {expanded && (
        <div className="px-3 pb-3 space-y-2 border-t border-line">
          {toolCall.inputDelta && (
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-charcoal-soft pt-2 pb-1">
                Input
              </p>
              <pre className="text-[11px] text-charcoal font-mono bg-cream rounded p-2 overflow-x-auto whitespace-pre-wrap break-words">
                {toolCall.inputDelta}
              </pre>
            </div>
          )}

          {toolCall.result !== undefined && (
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-charcoal-soft pt-1 pb-1">
                Result
              </p>
              {/* af_propose_template_patch: render rich preview or clarification notice */}
              {toolCall.name === 'af_propose_template_patch' &&
              renderProposePatchResult(toolCall.result) !== null ? (
                <div className="pt-1">{renderProposePatchResult(toolCall.result)}</div>
              ) : (
                <pre className="text-[11px] text-charcoal font-mono bg-cream rounded p-2 overflow-x-auto whitespace-pre-wrap break-words">
                  {typeof toolCall.result === 'string'
                    ? toolCall.result
                    : JSON.stringify(toolCall.result, null, 2)}
                </pre>
              )}
            </div>
          )}

          {toolCall.error && <p className="text-[11px] text-rust font-mono">{toolCall.error}</p>}

          {citationLink && (
            <Link
              to={citationLink}
              className="inline-flex items-center gap-1 text-[11px] font-mono text-teal-deep hover:opacity-70 transition-opacity"
              aria-label="View source record"
            >
              View source →
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
