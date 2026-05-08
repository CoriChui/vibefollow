import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { cn } from '@/lib/utils';
import type { ToolCall } from '@/hooks/useChatStream';
import {
  TemplatePatchPreview,
  type PatchOperation,
} from '@/components/templates/TemplatePatchPreview';

/**
 * Component-pipeline preview tools (v2). Each emits a result with the
 * shape `{ status: 'preview', operation, beforeHtml, afterHtml,
 * confirmationToken, … }`. ToolCallCard routes their result body to the
 * iframe-diff `TemplatePatchPreview` instead of the raw-JSON dump.
 */
const PREVIEW_TOOL_NAMES = new Set<string>([
  'af_preview_set_component_slot',
  'af_preview_set_component_style',
  'af_preview_add_component',
  'af_preview_remove_component',
]);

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

// ── af_preview_* result shapes ────────────────────────────────────────────────

interface ComponentPreviewResult {
  status: 'preview';
  operation: PatchOperation;
  beforeHtml: string;
  afterHtml: string;
  /** Operation-specific identifier for the affected component (slot/style/remove). */
  componentId?: string;
  /** Component type added (add operation). */
  addedType?: string;
  /**
   * Pre-bound confirmation token for af_apply_component_change. Surfaced
   * via the "Apply" button in TemplatePatchPreview so the founder can
   * confirm without forcing the agent to interpret a natural-language
   * "yes" as a tool call.
   */
  confirmationToken?: string | null;
  confirmationExpiresAt?: string | null;
}

function isComponentPreviewResult(v: unknown): v is ComponentPreviewResult {
  if (!v || typeof v !== 'object') return false;
  const r = v as Record<string, unknown>;
  if (r.status !== 'preview') return false;
  const op = r.operation;
  return op === 'set_slot' || op === 'set_style' || op === 'add' || op === 'remove';
}

/** Short human description for the operation, used in the preview footer. */
function describeOperation(r: ComponentPreviewResult): string | undefined {
  switch (r.operation) {
    case 'set_slot':
      return r.componentId ? `Update component ${shortId(r.componentId)}` : 'Update component text';
    case 'set_style':
      return r.componentId ? `Style component ${shortId(r.componentId)}` : 'Style component';
    case 'add':
      return r.addedType ? `Add ${r.addedType}` : 'Add component';
    case 'remove':
      return r.componentId ? `Remove component ${shortId(r.componentId)}` : 'Remove component';
  }
}

function shortId(uuid: string): string {
  return uuid.length > 8 ? `${uuid.slice(0, 8)}…` : uuid;
}

/**
 * Render the result body for af_preview_* tool calls. Returns null if
 * the result doesn't look like a component-preview payload.
 */
function renderComponentPreviewResult(result: unknown): ReactNode {
  if (!isComponentPreviewResult(result)) return null;
  return (
    <TemplatePatchPreview
      beforeHtml={result.beforeHtml}
      afterHtml={result.afterHtml}
      operation={result.operation}
      description={describeOperation(result)}
      confirmationToken={result.confirmationToken ?? null}
    />
  );
}

export function ToolCallCard({ toolCall }: ToolCallCardProps) {
  // Tools whose result IS the user-facing deliverable (an iframe diff +
  // an Apply button) auto-expand on first render. Hiding them behind a
  // chevron caused founders to keep typing "yes"/"да" instead of clicking
  // Apply, because they never saw the button. Other tool calls keep the
  // click-to-expand affordance.
  const isPreviewDeliverable =
    PREVIEW_TOOL_NAMES.has(toolCall.name) &&
    toolCall.result !== undefined &&
    typeof toolCall.result === 'object' &&
    (toolCall.result as Record<string, unknown>).status === 'preview';
  const [expanded, setExpanded] = useState(isPreviewDeliverable);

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
              {/* Component-pipeline preview tools render the iframe diff inline. */}
              {PREVIEW_TOOL_NAMES.has(toolCall.name) &&
              renderComponentPreviewResult(toolCall.result) !== null ? (
                <div className="pt-1">{renderComponentPreviewResult(toolCall.result)}</div>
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
