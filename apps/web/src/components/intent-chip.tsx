/**
 * IntentChip — color-mapped pill for the 8 ReplyIntent values.
 *
 * Rendered as a plain inline <span> with Tailwind classes; no external
 * primitives beyond the cn() utility so tests are dependency-free.
 */
import { cn } from '@/lib/utils';
import type { ReplyIntent } from '@/lib/api-replies';

interface IntentChipProps {
  intent: ReplyIntent | null;
  className?: string;
}

/** Human-readable labels for each intent value */
export const INTENT_LABELS: Record<ReplyIntent, string> = {
  interested: 'Interested',
  objection: 'Objection',
  question: 'Question',
  meeting_request: 'Meeting request',
  unsubscribe_intent: 'Unsubscribe',
  support_issue: 'Support issue',
  out_of_office: 'Out of office',
  other: 'Other',
};

/** Tailwind classes (bg + text + border) per intent */
const INTENT_CLASSES: Record<ReplyIntent, string> = {
  interested: 'bg-green-100 text-green-800 border-green-300',
  objection: 'bg-amber-100 text-amber-800 border-amber-300',
  question: 'bg-blue-100 text-blue-800 border-blue-300',
  meeting_request: 'bg-violet-100 text-violet-800 border-violet-300',
  unsubscribe_intent: 'bg-red-100 text-red-800 border-red-300',
  support_issue: 'bg-orange-100 text-orange-800 border-orange-300',
  out_of_office: 'bg-gray-100 text-gray-600 border-gray-300',
  other: 'bg-slate-100 text-slate-600 border-slate-300',
};

export function IntentChip({ intent, className }: IntentChipProps) {
  if (!intent) return null;

  return (
    <span
      className={cn(
        'inline-flex items-center px-2.5 py-1 rounded-pill text-[11px] font-medium uppercase tracking-wide border-[1.5px] whitespace-nowrap',
        INTENT_CLASSES[intent],
        className,
      )}
      data-intent={intent}
    >
      {INTENT_LABELS[intent]}
    </span>
  );
}
