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
  const ready = email.status === 'ready' && email.html.length > 0;

  return (
    <Card className="overflow-hidden flex flex-col">
      {/* Eyebrow header bar */}
      <div className="px-4 py-2 bg-charcoal text-cream text-[11px] font-mono tracking-wide uppercase">
        {meta.eyebrow} →
      </div>

      <div className="p-4 flex-1 flex flex-col gap-3">
        {ready ? (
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
        ) : (
          /* Pending / skeleton state — no iframe */
          <div className="flex-1 flex items-center justify-center min-h-[14rem]">
            <p className="font-mono text-sm text-charcoal-soft animate-pulse">
              Writing your email…
            </p>
          </div>
        )}

        <Button variant="outline" onClick={onSend} disabled={!ready || sending} className="mt-auto">
          {sending ? 'Sending…' : meta.sendLabel}
        </Button>
      </div>
    </Card>
  );
}
