/**
 * Modal that collects an endpoint URL and event subscription set, then issues
 * the webhook endpoint.
 *
 * On success the parent receives the `IssuedWebhookEndpoint` (including the
 * one-time `signingSecret` plaintext) via `onIssued`, then closes this dialog.
 * The parent immediately opens `<RevealSigningSecretDialog>` — this dialog
 * never owns the secret.
 *
 * Validation contract mirrors the backend (`CreateWebhookDto` + service):
 *   - URL must parse and start with `https://`
 *   - `events[]` is empty (= subscribe-to-all toggle on) or a subset of the
 *     5 supported event types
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
import { Checkbox } from '@/components/ui/checkbox';
import {
  createWebhookEndpoint,
  SUPPORTED_WEBHOOK_EVENT_TYPES,
  type IssuedWebhookEndpoint,
  type SupportedWebhookEventType,
} from '@/lib/webhooks-client';

interface CreateWebhookDialogProps {
  projectId: string;
  open: boolean;
  onClose: () => void;
  onIssued: (issued: IssuedWebhookEndpoint) => void;
}

function isHttpsUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed.toLowerCase().startsWith('https://')) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function CreateWebhookDialog({
  projectId,
  open,
  onClose,
  onIssued,
}: CreateWebhookDialogProps) {
  const [url, setUrl] = useState('');
  const [urlBlurred, setUrlBlurred] = useState(false);
  // Default to subscribe-to-all: the most permissive option mirrors the
  // backend default and lets a curious founder explore every event type
  // without having to know them by name upfront.
  const [subscribeAll, setSubscribeAll] = useState(true);
  const [selectedEvents, setSelectedEvents] = useState<Set<SupportedWebhookEventType>>(
    new Set(SUPPORTED_WEBHOOK_EVENT_TYPES),
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset on open so the founder always sees a clean form.
  useEffect(() => {
    if (open) {
      setUrl('');
      setUrlBlurred(false);
      setSubscribeAll(true);
      setSelectedEvents(new Set(SUPPORTED_WEBHOOK_EVENT_TYPES));
      setSubmitting(false);
      setError(null);
    }
  }, [open]);

  const urlValid = isHttpsUrl(url);
  const showUrlError = urlBlurred && url.length > 0 && !urlValid;
  // Empty selection is allowed in the backend (=subscribe-to-all), but if
  // the founder has explicitly toggled OFF the "Subscribe to all" switch
  // then they must pick at least one event — otherwise the explicit choice
  // and the submitted shape disagree.
  const eventsValid = subscribeAll || selectedEvents.size > 0;
  const isValid = urlValid && eventsValid;

  function toggleEvent(event: SupportedWebhookEventType, next: boolean) {
    setSelectedEvents((prev) => {
      const out = new Set(prev);
      if (next) out.add(event);
      else out.delete(event);
      return out;
    });
  }

  function toggleSubscribeAll(next: boolean) {
    setSubscribeAll(next);
    if (next) {
      // Re-check every box for visual feedback. The submitted shape is still
      // [] (subscribe-to-all) — this is purely to reflect the toggle in the
      // checkbox row.
      setSelectedEvents(new Set(SUPPORTED_WEBHOOK_EVENT_TYPES));
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setUrlBlurred(true);
    if (!isValid) {
      if (!urlValid) {
        setError('Enter a valid https:// URL.');
      } else {
        setError('Select at least one event type, or enable "Subscribe to all events".');
      }
      return;
    }
    setError(null);
    setSubmitting(true);
    const events = subscribeAll ? [] : [...selectedEvents];
    try {
      const issued = await createWebhookEndpoint(projectId, { url: url.trim(), events });
      onIssued(issued);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create webhook endpoint');
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!submitting && !next) onClose();
      }}
    >
      <DialogContent
        className="md:bg-paper md:border-[1.5px] md:border-charcoal md:rounded-card md:max-w-[520px] px-5 pb-5 md:px-6 md:pb-6"
        aria-label="Create new webhook endpoint"
      >
        <DialogHeader>
          <DialogTitle className="font-serif font-bold text-[20px] [font-variation-settings:'opsz'_20,'SOFT'_50]">
            Create webhook endpoint
          </DialogTitle>
          <DialogDescription className="text-[13px] text-charcoal-soft">
            Vibefollow will POST signed event payloads to this URL. Verify each request with the
            signing secret shown after creation.
          </DialogDescription>
        </DialogHeader>

        <form
          onSubmit={(e) => {
            void handleSubmit(e);
          }}
          className="space-y-5 mt-2"
        >
          {/* ── URL ────────────────────────────────────────────────────── */}
          <div>
            <Label
              htmlFor="dev-create-webhook-url"
              className="block text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft mb-1.5"
            >
              Endpoint URL
            </Label>
            <Input
              id="dev-create-webhook-url"
              type="url"
              inputMode="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onBlur={() => setUrlBlurred(true)}
              placeholder="https://api.example.com/vibefollow/webhooks"
              autoFocus
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              aria-label="Webhook endpoint URL"
              aria-invalid={showUrlError ? 'true' : undefined}
              className="h-11 md:h-10"
            />
            {showUrlError ? (
              <p className="mt-1 text-[12px] text-rust" role="alert">
                URL must start with <code className="font-mono">https://</code>.
              </p>
            ) : (
              <p className="mt-1 text-[11px] font-mono text-charcoal-soft">
                Must use https. Plain http is rejected.
              </p>
            )}
          </div>

          {/* ── Events ────────────────────────────────────────────────── */}
          <div>
            <p className="block text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft mb-2">
              Subscribed events
            </p>

            <label className="flex items-center gap-2.5 mb-3 cursor-pointer select-none">
              <Checkbox
                checked={subscribeAll}
                onCheckedChange={(v) => toggleSubscribeAll(v === true)}
                aria-label="Subscribe to all events"
              />
              <span className="text-[13px] text-charcoal">Subscribe to all events</span>
            </label>

            <div className="space-y-2 pl-1">
              {SUPPORTED_WEBHOOK_EVENT_TYPES.map((event) => {
                const checked = subscribeAll || selectedEvents.has(event);
                const id = `dev-create-webhook-event-${event}`;
                return (
                  <label
                    key={event}
                    htmlFor={id}
                    className={`flex items-center gap-2.5 cursor-pointer select-none ${
                      subscribeAll ? 'opacity-60' : ''
                    }`}
                  >
                    <Checkbox
                      id={id}
                      checked={checked}
                      onCheckedChange={(v) => toggleEvent(event, v === true)}
                      disabled={subscribeAll}
                      aria-label={`Subscribe to ${event}`}
                    />
                    <code className="font-mono text-[12px] text-charcoal">{event}</code>
                  </label>
                );
              })}
            </div>
            {!eventsValid && (
              <p className="mt-2 text-[12px] text-rust" role="alert">
                Pick at least one event, or enable &ldquo;Subscribe to all events&rdquo;.
              </p>
            )}
          </div>

          {error && (
            <p className="text-sm text-rust" role="alert">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-3 pt-2 border-t-[1.5px] border-line">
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
              aria-label="Create webhook endpoint"
            >
              {submitting ? 'Creating…' : 'Create endpoint'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
