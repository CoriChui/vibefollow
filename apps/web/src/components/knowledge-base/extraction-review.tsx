import { useState } from 'react';
import { Card } from '@/components/ui/card';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { commitExtraction, type ExtractionResult, type CommitResult } from '@/lib/kb-upload-client';

// ── Props ─────────────────────────────────────────────────────────────────────

export interface ExtractionReviewProps {
  extraction: ExtractionResult;
  projectId: string;
  onCommitted: (result: CommitResult) => void;
  onCancel: () => void;
}

// ── Component ─────────────────────────────────────────────────────────────────

export function ExtractionReview({
  extraction,
  projectId,
  onCommitted,
  onCancel,
}: ExtractionReviewProps) {
  // All sections checked by default (opt-out, not opt-in)
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(extraction.sections.map((s) => s.id)),
  );
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [committing, setCommitting] = useState(false);
  const [commitError, setCommitError] = useState<string | null>(null);

  const selectedCount = selected.size;
  const totalTokens = extraction.sections
    .filter((s) => selected.has(s.id))
    .reduce((sum, s) => sum + s.tokenCount, 0);

  function toggleSection(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  function toggleExpanded(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  async function handleCommit() {
    if (selectedCount === 0 || committing) return;
    setCommitError(null);
    setCommitting(true);
    try {
      const result = await commitExtraction(projectId, extraction.extractionId, [...selected]);
      onCommitted(result);
    } catch (err) {
      setCommitError(err instanceof Error ? err.message : 'Commit failed');
    } finally {
      setCommitting(false);
    }
  }

  return (
    <Card variant="paper" className="p-8 space-y-6">
      {/* Header */}
      <div>
        <Eyebrow tone="rust" prefix="arrow" className="mb-2">
          Extracted from <em className="not-italic font-medium">{extraction.filename}</em>
        </Eyebrow>
        <p className="text-sm text-charcoal-soft">
          Pick the sections you want in the knowledge base.
        </p>
      </div>

      {/* Section list */}
      <div className="space-y-3">
        {extraction.sections.map((section) => {
          const isChecked = selected.has(section.id);
          const isExpanded = expanded.has(section.id);
          const headingText = section.heading ?? `Section`;

          return (
            <div
              key={section.id}
              className="border-[1.5px] border-charcoal/20 rounded-card bg-cream-warm px-5 py-4"
            >
              <div className="flex items-start gap-3">
                {/* Checkbox */}
                <Checkbox
                  id={`section-${section.id}`}
                  checked={isChecked}
                  onCheckedChange={() => toggleSection(section.id)}
                  className="mt-[3px] flex-none cursor-pointer"
                  aria-label={headingText}
                />

                {/* Content */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-start justify-between gap-4">
                    <label
                      htmlFor={`section-${section.id}`}
                      className="font-serif text-[16px] font-semibold text-charcoal cursor-pointer leading-snug"
                    >
                      {headingText}
                    </label>
                    <span className="flex-none font-mono text-[11px] text-charcoal-soft whitespace-nowrap">
                      {section.tokenCount.toLocaleString()} tokens
                    </span>
                  </div>

                  {/* Preview */}
                  <p className="mt-1 text-[13px] text-charcoal-soft leading-relaxed">
                    {section.preview}
                    {section.preview.length < section.fullText.length && !isExpanded && '…'}
                  </p>

                  {/* Show full text toggle */}
                  {section.fullText.length > section.preview.length && (
                    <button
                      type="button"
                      onClick={() => toggleExpanded(section.id)}
                      className="mt-2 text-[12px] font-mono text-charcoal-soft hover:text-charcoal underline underline-offset-2 cursor-pointer"
                      aria-expanded={isExpanded}
                      aria-controls={`full-text-${section.id}`}
                    >
                      {isExpanded ? 'Hide full text ▴' : 'Show full text ▾'}
                    </button>
                  )}

                  {/* Full text block */}
                  {isExpanded && (
                    <div
                      id={`full-text-${section.id}`}
                      className="mt-3 bg-cream-warm border-[1.5px] border-charcoal/30 rounded-[10px] p-4 font-mono text-[12px] whitespace-pre-wrap text-charcoal"
                    >
                      {section.fullText}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Commit error banner */}
      {commitError && (
        <p
          className="text-sm text-rust bg-rust/5 border border-rust/20 rounded-card px-4 py-3"
          role="alert"
        >
          {commitError}
        </p>
      )}

      {/* Footer */}
      <div className="flex items-center justify-between pt-4 border-t-[1.5px] border-line gap-4">
        <p className="text-sm text-charcoal-soft" data-testid="selection-summary">
          {selectedCount} of {extraction.sections.length} sections selected ·{' '}
          {totalTokens.toLocaleString()} tokens
        </p>

        <div className="flex gap-3">
          <Button variant="default" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            variant="orange"
            onClick={() => void handleCommit()}
            disabled={selectedCount === 0 || committing}
          >
            {committing ? 'Committing…' : 'Commit to KB'}
          </Button>
        </div>
      </div>
    </Card>
  );
}
