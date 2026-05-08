/**
 * SequenceStepList — renders the ordered steps of a sequence.
 *
 * Shows step index, template name (or ID prefix), delayHours, and optional variantKey.
 * Used inside the side panel on the /sequences route.
 */
import type { SequenceStep } from '@/lib/api/sequences';

interface SequenceStepListProps {
  steps: SequenceStep[];
}

function formatDelay(hours: number): string {
  if (hours === 0) return 'immediately';
  if (hours < 24) return `after ${hours}h`;
  const days = Math.round(hours / 24);
  return `after ${days}d`;
}

export function SequenceStepList({ steps }: SequenceStepListProps) {
  if (steps.length === 0) {
    return <p className="text-sm text-charcoal-soft font-mono px-1">No steps configured yet.</p>;
  }

  return (
    <ol className="space-y-3" aria-label="Sequence steps">
      {steps.map((step, i) => (
        <li
          key={step.id}
          className="flex items-start gap-3 p-3 rounded-card border-[1.5px] border-line bg-cream-warm"
        >
          {/* Step index bubble */}
          <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-charcoal text-cream text-[11px] font-mono font-bold flex-none mt-0.5">
            {i + 1}
          </span>

          <div className="flex-1 min-w-0 space-y-0.5">
            {/* Template — templateId can be null (sequence steps allow it on the
                backend DTO; seed data + manual creates frequently leave it
                empty). Guard before calling .slice() or the side panel
                crashes the whole route. */}
            <p className="text-[13px] font-medium text-charcoal truncate">
              {step.templateName ??
                (step.templateId ? `Template ${step.templateId.slice(0, 8)}…` : 'No template')}
            </p>

            {/* Delay */}
            <p className="text-[11px] font-mono text-charcoal-soft">
              Send {formatDelay(step.delayHours)}
            </p>

            {/* Variant key (optional) */}
            {step.variantKey && (
              <p className="text-[11px] font-mono text-charcoal-soft">
                Variant: <span className="text-charcoal">{step.variantKey}</span>
              </p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
