import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import type { StarterEmail } from '@/lib/starter-emails-client';

interface StarterEmailPaneProps {
  email: StarterEmail;
  onSend: () => void;
  sending: boolean;
  /** Label shown in the pending/writing state. Defaults to 'Writing your email…'. */
  pendingLabel?: string;
  /**
   * Optional content rendered inside the pending branch instead of the
   * `pendingLabel` pulse. When provided the pulse is suppressed; when absent
   * the existing `pendingLabel` behaviour is preserved.
   */
  pendingContent?: ReactNode;
}

/** Replace template placeholders with a friendly sample name so the preview
 *  reads like a real email instead of exposing raw `{{first_name}}` tokens. */
const SAMPLE_NAME = 'Alex';
function fillSample(value: string): string {
  return value.replaceAll('{{first_name}}', SAMPLE_NAME);
}

/** Email-client style reading pane for one starter email: labeled subject row,
 *  the branded email at its natural width (the wizard card fits the 600px
 *  template — no scaling), a labeled alternate-subjects list, one send button. */
export function StarterEmailPane({
  email,
  onSend,
  sending,
  pendingLabel = 'Writing your email…',
  pendingContent,
}: StarterEmailPaneProps) {
  const hasHtml = email.status === 'ready' && email.html.length > 0;
  const hasTextFallback = email.status === 'ready' && email.html.length === 0;

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-card border-[1.5px] border-line bg-paper overflow-hidden">
        {hasHtml ? (
          <>
            <div className="px-4 py-3 border-b border-line">
              <p className="font-mono text-[10px] uppercase tracking-wide text-charcoal-soft">
                Subject
              </p>
              <p className="font-serif text-base text-charcoal">
                {fillSample(email.subjectSamples[0] ?? '')}
              </p>
            </div>
            {/* Sandboxed, scrolls internally; the email's own max-width centers it */}
            <iframe
              title="Email preview"
              srcDoc={fillSample(email.html)}
              sandbox=""
              className="w-full h-[26rem] bg-white"
            />
          </>
        ) : hasTextFallback ? (
          /* Ready but no html — render plain text so the pane always shows content */
          <div className="p-4 max-h-[26rem] overflow-auto">
            <div className="whitespace-pre-wrap font-sans text-sm text-charcoal">
              {fillSample(email.text)}
            </div>
          </div>
        ) : (
          /* Pending / writing state — no iframe */
          <div className="flex items-center justify-center h-[26rem]">
            {pendingContent != null ? (
              pendingContent
            ) : (
              <p className="font-mono text-sm text-charcoal-soft animate-pulse">{pendingLabel}</p>
            )}
          </div>
        )}
      </div>

      {hasHtml && email.subjectSamples.length > 1 && (
        <div>
          <p
            id="alt-subjects-label"
            className="font-mono text-[10px] uppercase tracking-wide text-charcoal-soft mb-1"
          >
            It also rotates these subject lines
          </p>
          <ul aria-labelledby="alt-subjects-label">
            {email.subjectSamples.slice(1).map((s) => (
              <li
                key={s}
                className="text-sm text-charcoal-soft py-1 border-b border-dashed border-line last:border-0"
              >
                {fillSample(s)}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Send: only enabled with real html — backend 404s on empty-html rows */}
      <Button
        variant="outline"
        onClick={onSend}
        disabled={!hasHtml || sending}
        className="w-full max-w-xs mx-auto"
      >
        {sending ? 'Sending…' : 'Send this email to my inbox'}
      </Button>
    </div>
  );
}
