/**
 * ExtractedDataCard — displays structured data extracted from an inbound reply.
 *
 * Four sections: meetingProposals, requestedFeatures, blockers, competitorMentions.
 * Empty arrays and nullish fields are skipped; if everything is empty the card
 * renders an empty-state line ("No structured data extracted").
 */
import type { ExtractedData } from '@/lib/api-replies';

interface ExtractedDataCardProps {
  extractedData: ExtractedData | null;
}

interface SectionProps {
  label: string;
  items: string[];
}

function Section({ label, items }: SectionProps) {
  if (items.length === 0) return null;
  return (
    <div>
      <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-charcoal-soft mb-1.5">
        {label}
      </p>
      <ul className="list-disc list-inside space-y-0.5">
        {items.map((item, i) => (
          <li key={i} className="text-[13px] text-charcoal leading-[1.5]">
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ExtractedDataCard({ extractedData }: ExtractedDataCardProps) {
  const meetingProposals = extractedData?.meetingProposals ?? [];
  const requestedFeatures = extractedData?.requestedFeatures ?? [];
  const blockers = extractedData?.blockers ?? [];
  const competitorMentions = extractedData?.competitorMentions ?? [];

  const hasAny =
    meetingProposals.length > 0 ||
    requestedFeatures.length > 0 ||
    blockers.length > 0 ||
    competitorMentions.length > 0;

  return (
    <div
      className="rounded-[10px] bg-cream-warm border-[1.5px] border-line p-4 space-y-4"
      aria-label="Extracted data"
    >
      <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-rust">Extracted data</p>

      {!hasAny ? (
        <p className="text-[13px] text-charcoal-soft">No structured data extracted.</p>
      ) : (
        <div className="space-y-4">
          <Section label="Meeting proposals" items={meetingProposals} />
          <Section label="Requested features" items={requestedFeatures} />
          <Section label="Blockers" items={blockers} />
          <Section label="Competitor mentions" items={competitorMentions} />
        </div>
      )}
    </div>
  );
}
