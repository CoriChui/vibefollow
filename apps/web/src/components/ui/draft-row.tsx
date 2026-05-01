import * as React from 'react';
import { cn } from '@/lib/utils';
import { Pill } from './badge';

export interface DraftRowRecipient {
  name: string;
  email: string;
  initials: string;
  avatarColor: string;
}

export interface DraftRowCountdown {
  value: string;
  label: string;
}

export interface DraftRowReasoning {
  trigger: string;
  text: string;
  actions: React.ReactNode;
}

export interface DraftRowProps extends React.HTMLAttributes<HTMLDivElement> {
  recipient: DraftRowRecipient;
  subject: string;
  status: 'pending' | 'approved' | 'sent' | 'skipped';
  countdown: DraftRowCountdown;
  confidence: number;
  expanded?: boolean;
  bodyPreview?: React.ReactNode;
  reasoning?: DraftRowReasoning;
}

const statusLabel: Record<DraftRowProps['status'], string> = {
  pending: 'Pending',
  approved: 'Approved',
  sent: 'Auto-sent',
  skipped: 'Skipped',
};

const DraftRow = React.forwardRef<HTMLDivElement, DraftRowProps>(
  (
    {
      className,
      recipient,
      subject,
      status,
      countdown,
      confidence,
      expanded = false,
      bodyPreview,
      reasoning,
      onClick,
      ...props
    },
    ref,
  ) => {
    const confidencePct = `${Math.round(confidence * 100)}%`;

    return (
      <div
        ref={ref}
        className={cn(
          'border-b-[1.5px] border-line last:border-b-0',
          expanded ? 'bg-cream-warm' : '',
          className,
        )}
        {...props}
      >
        {/* Main row */}
        <div
          role="button"
          tabIndex={0}
          onClick={onClick}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onClick?.(e as unknown as React.MouseEvent<HTMLDivElement>);
            }
          }}
          className={cn(
            'grid gap-4 px-5 py-4 items-center cursor-pointer transition-colors hover:bg-cream-warm',
            expanded ? 'border-b-[1.5px] border-dashed border-line-strong' : '',
          )}
          style={{ gridTemplateColumns: '220px 1fr 110px 110px 90px' }}
        >
          {/* Recipient */}
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-9 h-9 rounded-full flex-none grid place-items-center font-serif font-bold text-[14px] text-cream border-[1.5px] border-charcoal"
              style={{ backgroundColor: recipient.avatarColor }}
            >
              {recipient.initials}
            </div>
            <div className="min-w-0">
              <div className="font-medium text-[14px] text-charcoal truncate leading-tight">
                {recipient.name}
              </div>
              <div className="font-mono text-[11px] text-charcoal-soft mt-0.5 truncate">
                {recipient.email}
              </div>
            </div>
          </div>

          {/* Subject */}
          <div className="font-serif font-medium text-[15px] text-charcoal truncate [font-variation-settings:'opsz'_14,'SOFT'_30]">
            {subject}
          </div>

          {/* Status pill */}
          <Pill variant={status}>{statusLabel[status]}</Pill>

          {/* Countdown */}
          <div className="font-mono text-[13px] font-medium text-charcoal text-right">
            <div>{countdown.value}</div>
            <div className="text-[10px] uppercase tracking-[0.1em] text-charcoal-soft mt-[1px] font-sans">
              {countdown.label}
            </div>
          </div>

          {/* Confidence */}
          <div className="flex items-center gap-1.5 justify-end">
            <div className="w-9 h-1 bg-cream-deep rounded-sm overflow-hidden border border-line-strong">
              <div className="h-full bg-teal rounded-sm" style={{ width: confidencePct }} />
            </div>
            <span className="font-mono text-[12px] font-medium">{confidence.toFixed(2)}</span>
          </div>
        </div>

        {/* Expanded body */}
        {expanded && (bodyPreview || reasoning) && (
          <div
            className="grid gap-6 px-6 py-5 pb-6 bg-cream rounded-[12px] m-3 mt-0"
            style={{ gridTemplateColumns: '1.6fr 1fr' }}
          >
            {/* Body preview */}
            <div className="font-serif text-[15px] leading-[1.6] text-charcoal [font-variation-settings:'opsz'_14,'SOFT'_30]">
              {bodyPreview}
            </div>

            {/* Reasoning card */}
            {reasoning && (
              <div className="bg-cream-warm border-[1.5px] border-charcoal rounded-[12px] p-4">
                <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-rust mb-3">
                  &#8627; Why this draft
                </div>
                <div className="font-serif font-semibold text-[15px] mb-2 [font-variation-settings:'opsz'_14,'SOFT'_50]">
                  {reasoning.trigger}
                </div>
                <div className="text-[13px] leading-[1.55] text-charcoal-soft mb-3">
                  {reasoning.text}
                </div>
                <div className="flex gap-2 mt-3 pt-3 border-t border-line">{reasoning.actions}</div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  },
);
DraftRow.displayName = 'DraftRow';

export { DraftRow };
