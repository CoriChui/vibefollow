import type { ReactNode } from 'react';
import { Card } from '@/components/ui/card';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Button } from '@/components/ui/button';

export function SettingsSection({
  eyebrow,
  title,
  description,
  children,
  onSave,
  saving = false,
  dirty,
  saved = false,
  error = null,
  saveLabel = 'Save',
}: {
  eyebrow: string;
  title: string;
  description?: string;
  children: ReactNode;
  /** When provided, renders the canonical per-section save footer. */
  onSave?: () => void;
  saving?: boolean;
  /** Save is disabled when explicitly false (nothing changed). */
  dirty?: boolean;
  saved?: boolean;
  error?: string | null;
  saveLabel?: string;
}) {
  return (
    <Card variant="paper" className="p-4 md:p-6 lg:p-7 space-y-5">
      <div className="space-y-1">
        <Eyebrow tone="rust" prefix="arrow">
          {eyebrow}
        </Eyebrow>
        <h2 className="font-serif font-bold text-[20px] text-charcoal [font-variation-settings:'opsz'_20,'SOFT'_50]">
          {title}
        </h2>
        {description && (
          <p className="text-[13px] text-charcoal-soft leading-[1.55]">{description}</p>
        )}
      </div>
      {children}
      {onSave && (
        <div className="flex items-center justify-end gap-3 border-t border-line pt-4">
          {error ? (
            <p className="text-[13px] font-mono text-rust mr-auto" role="alert">
              {error}
            </p>
          ) : saved ? (
            <p className="text-[13px] font-mono text-teal-deep mr-auto">Saved</p>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={saving || dirty === false}
            onClick={onSave}
          >
            {saving ? 'Saving…' : saveLabel}
          </Button>
        </div>
      )}
    </Card>
  );
}
