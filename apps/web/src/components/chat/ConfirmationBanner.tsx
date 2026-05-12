/**
 * ConfirmationBanner — yellow banner rendered above MessageInput when the AI
 * requests founder approval before executing a destructive tool.
 *
 * The banner shows a human-friendly description of the pending action and two
 * buttons: Confirm and Cancel.
 */

export interface ConfirmationBannerProps {
  toolUseId: string;
  toolName: string;
  args: Record<string, unknown>;
  token: string;
  onConfirm: () => Promise<void>;
  onDismiss: () => void;
}

/** Build a short human-readable label for the pending action. */
function humanLabel(toolName: string, args: Record<string, unknown>): string {
  if (toolName === 'af_pause_user') {
    if (args['mode'] === 'single' && typeof args['userId'] === 'string') {
      const days = typeof args['days'] === 'number' ? args['days'] : null;
      return days != null
        ? `pause user ${args['userId']} for ${days} days`
        : `pause user ${args['userId']}`;
    }
    if (args['mode'] === 'cohort') {
      const cohort = args['cohort'];
      const filterStr = cohort ? JSON.stringify(cohort) : '';
      // `mode === 'cohort'` is the chat tool's wire-name; keep the backend
      // arg names verbatim for grep-discoverability, but render "cluster"
      // in the founder-facing confirmation banner.
      return `pause users (cluster: ${filterStr})`;
    }
  }
  if (toolName === 'af_edit_draft') {
    const draftId = typeof args['draftId'] === 'string' ? args['draftId'] : '?';
    const changes = args['changes'] ? JSON.stringify(args['changes']) : '';
    return `edit draft ${draftId}: ${changes}`;
  }
  if (toolName === 'af_resume_user') {
    return `resume user ${String(args['userId'] ?? '?')}`;
  }
  if (toolName === 'af_pause_project') {
    return `pause project`;
  }
  if (toolName === 'af_resume_project') {
    return `resume project`;
  }
  // Fallback: show tool name + args JSON
  return `${toolName} with args ${JSON.stringify(args)}`;
}

export function ConfirmationBanner({
  toolName,
  args,
  onConfirm,
  onDismiss,
}: ConfirmationBannerProps) {
  const label = humanLabel(toolName, args);

  return (
    <div
      className="px-5 py-3 bg-mustard/20 border-t border-mustard/40"
      role="alert"
      aria-label="Action confirmation required"
      data-testid="confirmation-banner"
    >
      <p className="text-[13px] text-charcoal font-medium mb-3">
        I&apos;m about to <span className="font-mono text-[12px] text-charcoal">{label}</span>
      </p>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => {
            void onConfirm();
          }}
          className="px-3 py-1.5 bg-charcoal text-cream text-[12px] font-mono rounded-[6px] hover:opacity-80 transition-opacity"
          aria-label="Confirm action"
          data-testid="confirmation-confirm-btn"
        >
          Confirm
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="px-3 py-1.5 bg-cream border border-line text-charcoal-soft text-[12px] font-mono rounded-[6px] hover:opacity-80 transition-opacity"
          aria-label="Cancel action"
          data-testid="confirmation-cancel-btn"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
