import { Link } from 'react-router';

export interface PipelineCounts {
  drafting: number;
  needsReview: number;
  sendingSoon: number;
  sent: number;
  replies: number;
  converted: number;
}

// Each stage deep-links into the queue pre-filtered to the matching status tab
// (the `tab` query param the queue reads on mount). Replies → Inbox. Converted
// has no queue status, so it opens the queue unfiltered.
const STAGES: Array<{ key: keyof PipelineCounts; label: string; to: string; accent?: boolean }> = [
  { key: 'drafting', label: 'Drafting', to: '/projects/queue?tab=pending' },
  { key: 'needsReview', label: 'Needs review', to: '/projects/queue?tab=escalated' },
  { key: 'sendingSoon', label: 'Sending soon', to: '/projects/queue?tab=approved' },
  { key: 'sent', label: 'Sent', to: '/projects/queue?tab=auto_sent' },
  { key: 'replies', label: 'Replies', to: '/projects/replies' },
  { key: 'converted', label: 'Converted', to: '/projects/queue', accent: true },
];

export function PipelineStrip({ counts }: { counts: PipelineCounts }) {
  return (
    <div className="flex flex-wrap items-stretch gap-2">
      {STAGES.map((s, i) => (
        <div key={s.key} className="flex items-center gap-2">
          <Link
            to={s.to}
            aria-label={s.label}
            className={`flex flex-col items-center rounded-card border px-4 py-2 min-w-[92px] transition-colors ${
              s.accent
                ? 'border-rust/40 bg-cream-warm hover:border-rust'
                : 'border-line bg-paper hover:border-charcoal'
            }`}
          >
            <span className={`font-serif text-lg ${s.accent ? 'text-rust' : 'text-charcoal'}`}>
              {counts[s.key]}
            </span>
            <span className="font-mono text-[10px] uppercase tracking-wide text-charcoal-soft">
              {s.label}
            </span>
          </Link>
          {i < STAGES.length - 1 && (
            <span className="text-charcoal-soft" aria-hidden="true">
              →
            </span>
          )}
        </div>
      ))}
    </div>
  );
}
