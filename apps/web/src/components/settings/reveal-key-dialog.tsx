/**
 * "You see this once" dialog. Plaintext is shown in a monospace block with a
 * copy-to-clipboard primary action. Critical UX guards:
 *
 *  - Outside-click is disabled (Radix `onPointerDownOutside` is preventDefault'd)
 *  - ESC key is disabled (`onEscapeKeyDown` is preventDefault'd)
 *  - Only the explicit "I've saved it" button closes the dialog
 *  - On close, a non-blocking warning toast tells the founder we can't
 *    re-show this key but they can always create a new one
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
import { type IssuedApiKey } from '@/lib/api-keys-client';

interface RevealKeyDialogProps {
  issued: IssuedApiKey | null;
  onClose: () => void;
  /**
   * Called with the warning copy after the founder closes the dialog. The
   * parent decides how to surface it (toast, inline banner, etc.).
   */
  onAfterClose?: (warning: string) => void;
}

const AFTER_CLOSE_WARNING =
  "You won't be able to see this key again — but you can always create a new one.";

export function RevealKeyDialog({ issued, onClose, onAfterClose }: RevealKeyDialogProps) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const open = issued !== null;

  async function handleCopy() {
    if (!issued) return;
    setCopyError(null);
    try {
      await navigator.clipboard.writeText(issued.plaintext);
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
      // Radix calls this on overlay click and ESC. We DO want the dialog to
      // unmount when our explicit button calls onClose; that path goes through
      // handleConfirmClose → onClose → parent sets `issued=null` → open=false.
      // Radix's own dismissal paths (overlay/ESC) are blocked below.
      onOpenChange={(next) => {
        if (!next) {
          // Should not happen because of the two preventDefault guards below;
          // kept as a safety net so a stuck dialog can't trap focus.
          handleConfirmClose();
        }
      }}
    >
      <DialogContent
        className="md:bg-paper md:border-[1.5px] md:border-orange md:rounded-card md:max-w-[560px] px-5 pb-5 md:px-6 md:pb-6"
        aria-label="Your new API key"
        onInteractOutside={(event) => {
          // Block overlay clicks and any focus-loss dismissals.
          event.preventDefault();
        }}
        onEscapeKeyDown={(event) => {
          // Block ESC key dismissal.
          event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle className="font-serif font-bold text-[20px] text-charcoal [font-variation-settings:'opsz'_20,'SOFT'_50]">
            Save this key now
          </DialogTitle>
          <DialogDescription className="text-[13px] text-charcoal-soft">
            This is the only time you&apos;ll see this key. If you lose it, you&apos;ll need to
            create a new one.
          </DialogDescription>
        </DialogHeader>

        {issued && (
          <div className="space-y-4 mt-2">
            <div className="space-y-1.5">
              <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft">
                {issued.name}
              </p>
              <code
                className="block w-full font-mono text-[13px] bg-cream-warm border-[1.5px] border-charcoal rounded-card px-3 py-2.5 break-all whitespace-pre-wrap"
                aria-label="Plaintext API key"
              >
                {issued.plaintext}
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
                aria-label="Copy API key to clipboard"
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
                aria-label="I've saved the API key"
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
