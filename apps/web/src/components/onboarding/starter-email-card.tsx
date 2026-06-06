import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { StarterEmail } from '@/lib/starter-emails-client';
import { MOMENT_META } from './moment-meta';

interface StarterEmailCardProps {
  email: StarterEmail;
  onSend: () => void;
  sending: boolean;
}

export function StarterEmailCard({ email, onSend, sending }: StarterEmailCardProps) {
  const meta = MOMENT_META[email.moment];
  const hasHtml = email.status === 'ready' && email.html.length > 0;
  const hasTextFallback = email.status === 'ready' && email.html.length === 0;

  return (
    <Card className="overflow-hidden flex flex-col">
      {/* Eyebrow header bar */}
      <div className="px-4 py-2 bg-charcoal text-cream text-[11px] font-mono tracking-wide uppercase">
        {meta.eyebrow} →
      </div>

      <div className="p-4 flex-1 flex flex-col gap-3">
        {hasHtml ? (
          <>
            {/* Primary subject */}
            <p className="font-serif text-base text-charcoal">{email.subjectSamples[0]}</p>

            {/* Branded preview iframe — sandboxed, no scripts */}
            <iframe
              title="Email preview"
              srcDoc={email.html}
              sandbox=""
              className="w-full h-56 rounded-chip border border-line bg-paper"
            />

            {/* Alternate subject chips */}
            {email.subjectSamples.length > 1 && (
              <div className="flex flex-wrap gap-1">
                {email.subjectSamples.slice(1).map((s) => (
                  <span
                    key={s}
                    className={cn(
                      'text-[10px] font-mono text-charcoal-soft',
                      'border border-line rounded-pill px-2 py-[2px]',
                    )}
                  >
                    {s}
                  </span>
                ))}
              </div>
            )}
          </>
        ) : hasTextFallback ? (
          /* Ready but no html — render plain text so the card always shows content */
          <div className="flex-1 min-h-[14rem] rounded-chip border border-line bg-paper overflow-auto p-3">
            <div className="whitespace-pre-wrap font-sans text-sm text-charcoal">{email.text}</div>
          </div>
        ) : (
          /* Pending / skeleton state — no iframe */
          <div className="flex-1 flex items-center justify-center min-h-[14rem]">
            <p className="font-mono text-sm text-charcoal-soft animate-pulse">
              Writing your email…
            </p>
          </div>
        )}

        {/* Send button: only enabled when real html is present — backend 404s on empty-html rows */}
        <Button
          variant="outline"
          onClick={onSend}
          disabled={!(email.status === 'ready' && email.html.length > 0) || sending}
          className="mt-auto"
        >
          {sending ? 'Sending…' : meta.sendLabel}
        </Button>
      </div>
    </Card>
  );
}
