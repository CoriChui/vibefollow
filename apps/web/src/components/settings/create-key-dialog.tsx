/**
 * Modal that collects a key `name` (1–64 chars) and issues the key.
 *
 * On success we hand the `IssuedApiKey` (including one-time `plaintext`) back
 * to the parent via `onIssued`, then close. The parent immediately opens
 * `<RevealKeyDialog>` with the plaintext — this dialog never owns the secret.
 */
import { useEffect, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { issueApiKey, type IssuedApiKey } from '@/lib/api-keys-client';

interface CreateKeyDialogProps {
  projectId: string;
  open: boolean;
  onClose: () => void;
  onIssued: (issued: IssuedApiKey) => void;
}

const MAX_NAME = 64;
const MIN_NAME = 1;

export function CreateKeyDialog({ projectId, open, onClose, onIssued }: CreateKeyDialogProps) {
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset state whenever the dialog re-opens so the founder always sees a
  // clean form (previous error / typed name shouldn't bleed across opens).
  useEffect(() => {
    if (open) {
      setName('');
      setError(null);
      setSubmitting(false);
    }
  }, [open]);

  const trimmedLen = name.trim().length;
  const isValid = trimmedLen >= MIN_NAME && trimmedLen <= MAX_NAME;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!isValid) {
      setError(`Name must be ${MIN_NAME}–${MAX_NAME} characters.`);
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const issued = await issueApiKey(projectId, { name: trimmed });
      onIssued(issued);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to issue API key');
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // Only allow closing while not submitting to avoid orphaning the
        // optimistic state (parent expects either onIssued or onClose).
        if (!submitting && !next) onClose();
      }}
    >
      <DialogContent
        className="md:bg-paper md:border-[1.5px] md:border-charcoal md:rounded-card md:max-w-[480px] px-5 pb-5 md:px-6 md:pb-6"
        aria-label="Create new API key"
      >
        <DialogHeader>
          <DialogTitle className="font-serif font-bold text-[20px] [font-variation-settings:'opsz'_20,'SOFT'_50]">
            Create API key
          </DialogTitle>
          <DialogDescription className="text-[13px] text-charcoal-soft">
            Give the key a name so you can recognize it later. Names are for your reference only —
            the actual secret is shown once after creation.
          </DialogDescription>
        </DialogHeader>

        <form
          onSubmit={(e) => {
            void handleSubmit(e);
          }}
          className="space-y-4 mt-2"
        >
          <div>
            <Label
              htmlFor="dev-create-key-name"
              className="block text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft mb-1.5"
            >
              Key name
            </Label>
            <Input
              id="dev-create-key-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Production backend"
              maxLength={MAX_NAME}
              autoFocus
              aria-label="API key name"
              aria-invalid={error ? 'true' : undefined}
              className="h-11 md:h-10"
            />
            <p className="mt-1 text-[11px] font-mono text-charcoal-soft">
              {trimmedLen}/{MAX_NAME}
            </p>
          </div>

          {error && (
            <p className="text-sm text-rust" role="alert">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <Button
              type="button"
              variant="secondary"
              size="touch"
              onClick={onClose}
              disabled={submitting}
              aria-label="Cancel"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="touch"
              disabled={submitting || !isValid}
              aria-label="Create API key"
            >
              {submitting ? 'Creating…' : 'Create key'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
