/**
 * "You see this once" dialog for webhook signing secrets. Mirrors the API-key
 * reveal dialog but with copy aimed at the verification flow. Critical UX
 * guards (identical to `reveal-key-dialog.tsx`):
 *
 *  - Outside-click is disabled (`onPointerDownOutside` / `onInteractOutside`
 *    are preventDefault'd)
 *  - ESC key is disabled (`onEscapeKeyDown` is preventDefault'd)
 *  - Only the explicit "I've saved it" button closes the dialog
 *
 * The plaintext is rendered in a monospace block, full-width, line-wrapped so
 * a 73-character `whsec_…` value never overflows. Copy-to-clipboard is the
 * primary action.
 */
import { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { type IssuedWebhookEndpoint } from '@/lib/webhooks-client';

interface RevealSigningSecretDialogProps {
  issued: IssuedWebhookEndpoint | null;
  onClose: () => void;
  /**
   * Called with a warning message after the founder explicitly closes the
   * dialog. The parent decides how to surface it (toast, inline banner, etc.).
   */
  onAfterClose?: (warning: string) => void;
}

const AFTER_CLOSE_WARNING =
  "You won't be able to see this signing secret again — but you can always recreate the endpoint.";

export function RevealSigningSecretDialog({
  issued,
  onClose,
  onAfterClose,
}: RevealSigningSecretDialogProps) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const open = issued !== null;

  async function handleCopy() {
    if (!issued) return;
    setCopyError(null);
    try {
      await navigator.clipboard.writeText(issued.signingSecret);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      setCopyError(
        err instanceof Error
          ? err.message
          : 'Could not copy automatically — select and copy manually.',
      );
    }
  }

  function handleConfirmClose() {
    onClose();
    onAfterClose?.(AFTER_CLOSE_WARNING);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          // Safety net only — the two preventDefault guards below block the
          // standard Radix dismissal paths (overlay click + ESC). If this ever
          // fires we still emit `onClose` rather than trapping focus.
          handleConfirmClose();
        }
      }}
    >
      <DialogContent
        className="md:bg-paper md:border-[1.5px] md:border-orange md:rounded-card md:max-w-[600px] px-5 pb-5 md:px-6 md:pb-6"
        aria-label="Your new webhook signing secret"
        onInteractOutside={(event) => {
          event.preventDefault();
        }}
        onEscapeKeyDown={(event) => {
          event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle className="font-serif font-bold text-[20px] text-charcoal [font-variation-settings:'opsz'_20,'SOFT'_50]">
            Save this signing secret now
          </DialogTitle>
          <DialogDescription className="text-[13px] text-charcoal-soft leading-[1.55]">
            This is the only time you&apos;ll see this signing secret. Store it in your environment
            as <code className="font-mono">VIBEFOLLOW_WEBHOOK_SECRET</code> — your backend uses it
            to verify each delivery via{' '}
            <code className="font-mono">vf.webhooks.constructEvent()</code>. If you lose it,
            you&apos;ll need to recreate the endpoint.
          </DialogDescription>
        </DialogHeader>

        {issued && (
          <div className="space-y-4 mt-2">
            <div className="space-y-1.5">
              <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft">
                Endpoint
              </p>
              <code
                className="block w-full font-mono text-[12px] text-charcoal-soft bg-cream-warm border-[1.5px] border-line rounded-card px-3 py-2 break-all whitespace-pre-wrap"
                aria-label="Endpoint URL"
              >
                {issued.url}
              </code>
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft">
                Signing secret
              </p>
              <code
                className="block w-full font-mono text-[13px] bg-cream-warm border-[1.5px] border-charcoal rounded-card px-3 py-2.5 break-all whitespace-pre-wrap"
                aria-label="Plaintext signing secret"
              >
                {issued.signingSecret}
              </code>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="primary"
                size="touch"
                onClick={() => {
                  void handleCopy();
                }}
                aria-label="Copy signing secret to clipboard"
              >
                {copied ? 'Copied!' : 'Copy to clipboard'}
              </Button>
              {copyError && (
                <p className="text-xs text-rust" role="alert">
                  {copyError}
                </p>
              )}
            </div>

            <div className="pt-2 border-t-[1.5px] border-line flex justify-end">
              <Button
                type="button"
                variant="secondary"
                size="touch"
                onClick={handleConfirmClose}
                aria-label="I've saved the signing secret"
              >
                I&apos;ve saved it
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export { AFTER_CLOSE_WARNING };
