/**
 * InsightAlert — renders a single `Insight` as a self-contained alert card.
 *
 * Pure and testable: the parent wires `onChat` to the real chat-open
 * mechanism (e.g. `useChatLauncher().submit`), keeping this component
 * free of context dependencies.
 *
 * Severity drives the left accent rail colour:
 *   urgent         → rust   (blocking, needs immediate attention)
 *   recommendation → mustard (advisory, worth acting on)
 *   observation    → neutral (informational only)
 *
 * Action variants:
 *   route  → React Router `<Link>` navigates in-app
 *   chat   → `<button>` fires `onChat(prompt)` — expands the dock with
 *             the prompt pre-loaded so the founder lands right in context
 *   null   → no action control rendered
 */

import { Link } from 'react-router';
import type { Insight } from '@/lib/insights-client';

const RAIL_CLASS: Record<string, string> = {
  urgent: 'border-l-rust',
  recommendation: 'border-l-mustard',
  observation: 'border-l-charcoal-soft',
};

const TITLE_COLOUR: Record<string, string> = {
  urgent: 'text-rust',
  recommendation: 'text-mustard',
  observation: 'text-charcoal',
};

const ACTION_CLASS: Record<string, string> = {
  urgent: 'border-rust text-rust hover:bg-rust/10',
  recommendation: 'border-mustard text-mustard hover:bg-mustard/10',
  observation: 'border-charcoal-soft text-charcoal-soft hover:bg-cream-warm',
};

interface Props {
  insight: Insight;
  onChat: (prompt: string) => void;
}

export function InsightAlert({ insight, onChat }: Props) {
  const { severity, title, body, action } = insight;

  const railClass = RAIL_CLASS[severity] ?? RAIL_CLASS['observation'];
  const titleColour = TITLE_COLOUR[severity] ?? TITLE_COLOUR['observation'];
  const actionClass = ACTION_CLASS[severity] ?? ACTION_CLASS['observation'];

  return (
    <div
      className={`flex items-start gap-4 rounded-card border-[1.5px] border-line border-l-[3px] ${railClass} bg-paper px-5 py-4`}
      data-testid={`insight-alert-${insight.kind}`}
    >
      <div className="flex-1 min-w-0">
        <p className={`font-serif font-semibold text-[14px] leading-snug ${titleColour}`}>
          {title}
        </p>
        <p className="text-[12px] text-charcoal-soft mt-1 leading-relaxed">{body}</p>
      </div>

      {action?.kind === 'route' && (
        <Link
          to={action.route}
          aria-label={action.label}
          className={`flex-none inline-flex items-center px-3 py-1.5 rounded-pill border-[1px] font-mono text-[11px] uppercase tracking-[0.12em] transition-colors ${actionClass}`}
        >
          {action.label}
        </Link>
      )}

      {action?.kind === 'chat' && (
        <button
          type="button"
          aria-label={action.label}
          onClick={() => onChat(action.prompt)}
          className={`flex-none inline-flex items-center px-3 py-1.5 rounded-pill border-[1px] font-mono text-[11px] uppercase tracking-[0.12em] transition-colors ${actionClass}`}
        >
          {action.label}
        </button>
      )}
    </div>
  );
}
