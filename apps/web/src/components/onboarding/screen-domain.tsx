import { useEffect, useState } from 'react';
import { register } from '@/lib/email-domain-client';
import type { EmailDomain } from '@/lib/email-domain-client';
import { getSettings, updateSettings } from '@/lib/settings-client';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { WizardBackLink } from '@/routes/onboarding/_wizard-shell';

const FQDN_REGEX = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i;
// Local-part RFC 5321 §4.1.2: dot-separated atoms, no leading/trailing dot,
// no consecutive dots. Mirror of the server-side regex in update-settings.dto.ts.
const LOCAL_PART_REGEX = /^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/;
// Pragmatic email check — server-side IsEmail validator is the source of
// truth; this only catches typos so the founder gets feedback before submit.
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface Props {
  projectId: string;
  /**
   * Pre-fill the Sending domain field from the homepage URL captured in step 1.
   * Empty string means "don't pre-fill". The founder can still edit / clear the
   * field; this only saves a typing step in the common case where the marketing
   * site and sending domain match.
   */
  defaultDomain?: string;
  onSuccess: (domain: EmailDomain) => void;
  onAlreadyRegistered: () => void;
  /**
   * Render the wizard back-link to /onboarding/kb (default true). The form is
   * now also embedded in Settings → Sending, where the wizard step no longer
   * exists; that surface passes `false` so we don't render a dead link into a
   * retired onboarding route.
   * @deprecated Use `embedded` instead. Kept for backward compatibility.
   */
  showBackLink?: boolean;
  /**
   * Render the sender-prefix and reply-to inputs (default true — the wizard
   * collects all three in one screen). Settings → Sending passes `false`: it
   * has its own dedicated "Sender address" and "Reply-to address" sections, so
   * this embed registers the DOMAIN ONLY and never touches those settings,
   * which keeps a single source of truth for them.
   * @deprecated Use `embedded` instead. Kept for backward compatibility.
   */
  showSenderFields?: boolean;
  /**
   * Chromeless Settings embed mode (default false = wizard). When true:
   * - suppresses WizardBackLink, Eyebrow, hero heading, and description
   * - hides sender-prefix and reply-to inputs
   * - skips persistSenderIdentity
   * - relabels the submit button to "Register domain"
   * The section's own SettingsSection provides the header in this mode.
   */
  embedded?: boolean;
}

export function ScreenDomain({
  projectId,
  defaultDomain = '',
  onSuccess,
  onAlreadyRegistered,
  showBackLink = true,
  showSenderFields = true,
  embedded = false,
}: Props) {
  // When embedded, the section owns the header; suppress chrome + sender fields.
  const effectiveShowBackLink = embedded ? false : showBackLink;
  const effectiveShowSenderFields = embedded ? false : showSenderFields;
  const [domain, setDomain] = useState(defaultDomain);
  const [fromLocalPart, setFromLocalPart] = useState('hello');
  // Optional reply-to. Blank → server-side fallback to the Postmark inbound
  // alias, which routes replies through our webhook for AI tone-classification
  // (REQ-072). A founder-supplied value overrides the alias and sends replies
  // directly to the founder's inbox; we still receive a copy via the webhook.
  const [replyTo, setReplyTo] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [localPartError, setLocalPartError] = useState<string | null>(null);
  const [replyToError, setReplyToError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);

  // Pre-fill the sender prefix from the project's saved Settings on mount so a
  // founder re-entering onboarding sees their actual current value instead of
  // a hardcoded 'hello' default. Best-effort: if the fetch fails (cold project,
  // network, etc.) the field keeps the 'hello' fallback.
  useEffect(() => {
    let cancelled = false;
    void getSettings(projectId)
      .then((s) => {
        if (cancelled) return;
        const savedPrefix = s.fromLocalPart;
        if (savedPrefix && savedPrefix.trim()) setFromLocalPart(savedPrefix);
        const savedReplyTo = s.replyTo;
        if (savedReplyTo && savedReplyTo.trim()) setReplyTo(savedReplyTo);
      })
      .catch(() => {
        // Swallow — 'hello' fallback is fine for a fresh project.
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  function validate(value: string): boolean {
    if (!value.trim()) {
      setValidationError('Sending domain is required.');
      return false;
    }
    if (!FQDN_REGEX.test(value.trim())) {
      setValidationError('Enter a valid domain, e.g. acme.io');
      return false;
    }
    setValidationError(null);
    return true;
  }

  function validateLocalPart(value: string): boolean {
    const trimmed = value.trim();
    if (!trimmed) {
      setLocalPartError('Sender address prefix is required.');
      return false;
    }
    if (trimmed.length > 64) {
      setLocalPartError('Max 64 characters.');
      return false;
    }
    if (!LOCAL_PART_REGEX.test(trimmed)) {
      setLocalPartError(
        'Lowercase letters, digits, dots, underscores, or dashes only; cannot start/end with a dot.',
      );
      return false;
    }
    setLocalPartError(null);
    return true;
  }

  /**
   * Reply-to is optional — blank is the default and routes replies through
   * our Postmark inbound webhook. Only validate when a value is present.
   */
  function validateReplyTo(value: string): boolean {
    const trimmed = value.trim();
    if (!trimmed) {
      setReplyToError(null);
      return true;
    }
    if (!EMAIL_REGEX.test(trimmed)) {
      setReplyToError('Enter a valid email address, e.g. founder@acme.io');
      return false;
    }
    setReplyToError(null);
    return true;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setApiError(null);

    if (!validate(domain)) return;
    // Sender prefix + reply-to are only collected (and validated) in the full
    // wizard form; the Settings embed (showSenderFields=false) owns those in
    // its own sections and registers the domain alone.
    if (effectiveShowSenderFields) {
      if (!validateLocalPart(fromLocalPart)) return;
      if (!validateReplyTo(replyTo)) return;
    }

    setSubmitting(true);

    // Helper — persist the founder's chosen sender prefix + reply-to. Runs on
    // BOTH the success and already-registered branches so re-entering
    // onboarding for an existing project still updates them. Errors surface to
    // the founder instead of being silently swallowed; previously a swallowed
    // failure meant the prefix would never persist and outbound mail would
    // silently fall back to `hello@<domain>`.
    const persistSenderIdentity = async (): Promise<boolean> => {
      // Settings embed owns sender prefix + reply-to in its own sections —
      // never write them from here.
      if (!effectiveShowSenderFields) return true;
      const trimmedPrefix = fromLocalPart.trim();
      const trimmedReplyTo = replyTo.trim();
      const patch: { fromLocalPart?: string; replyTo?: string } = {};
      if (trimmedPrefix) patch.fromLocalPart = trimmedPrefix;
      if (trimmedReplyTo) patch.replyTo = trimmedReplyTo;
      if (Object.keys(patch).length === 0) return true;
      try {
        await updateSettings(projectId, patch);
        return true;
      } catch (err) {
        setApiError(
          err instanceof Error
            ? `Sender details could not be saved: ${err.message}`
            : 'Sender details could not be saved.',
        );
        return false;
      }
    };

    try {
      const result = await register(projectId, { domain: domain.trim().toLowerCase() });
      const prefixOk = await persistSenderIdentity();
      if (!prefixOk) return; // error already surfaced
      onSuccess(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to register domain';
      const alreadyRegistered =
        message.toLowerCase().includes('already') ||
        (err instanceof Error && err.message.toLowerCase().includes('already'));
      if (alreadyRegistered) {
        // Domain already exists for this project — still let the founder set
        // the sender prefix this run.
        const prefixOk = await persistSenderIdentity();
        if (!prefixOk) return;
        onAlreadyRegistered();
      } else {
        setApiError(message);
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      {effectiveShowBackLink && (
        <div className="mb-8">
          <WizardBackLink to="/onboarding/kb" label="Knowledge base" />
        </div>
      )}
      {!embedded && (
        <>
          <Eyebrow tone="rust" prefix="arrow" className="mb-3">
            Sending domain
          </Eyebrow>
          <h2 className="font-serif font-black text-[32px] sm:text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
            Send from <em className="font-fraunces-display-soft italic text-orange">your</em> own
            domain.
          </h2>
          <p className="text-charcoal-soft text-base mb-12 max-w-[540px]">
            Enter the domain you&apos;ll send emails from. We&apos;ll generate the DNS records you
            need to add.
          </p>
        </>
      )}

      <form
        onSubmit={(e) => {
          void handleSubmit(e);
        }}
        className="space-y-4"
        aria-label="Domain registration form"
      >
        <div>
          <label htmlFor="sending-domain" className="block text-sm font-medium text-charcoal mb-1">
            Sending domain
          </label>
          <Input
            id="sending-domain"
            type="text"
            inputMode="url"
            value={domain}
            onChange={(e) => {
              setDomain(e.target.value);
              if (validationError) validate(e.target.value);
            }}
            placeholder="acme.io"
            aria-label="Sending domain"
            aria-describedby={validationError ? 'domain-error' : undefined}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            className="h-11 md:h-10"
          />
          {validationError && (
            <p id="domain-error" className="mt-1 text-xs text-rust" role="alert">
              {validationError}
            </p>
          )}
        </div>

        {effectiveShowSenderFields && (
          <>
            <div>
              <label
                htmlFor="from-local-part"
                className="block text-sm font-medium text-charcoal mb-1"
              >
                Sender prefix
              </label>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <Input
                  id="from-local-part"
                  type="text"
                  value={fromLocalPart}
                  onChange={(e) => {
                    const next = e.target.value.toLowerCase();
                    setFromLocalPart(next);
                    if (localPartError) validateLocalPart(next);
                  }}
                  placeholder="hello"
                  aria-label="Sender address prefix"
                  aria-describedby={localPartError ? 'local-part-error' : undefined}
                  autoComplete="off"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={64}
                  className="font-mono max-w-full sm:max-w-[220px] h-11 md:h-10"
                />
                <span className="font-mono text-sm text-charcoal-soft break-all sm:whitespace-nowrap">
                  @{domain.trim() || 'your-domain'}
                </span>
              </div>
              {localPartError && (
                <p id="local-part-error" className="mt-1 text-xs text-rust" role="alert">
                  {localPartError}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="reply-to" className="block text-sm font-medium text-charcoal mb-1">
                Reply-to address <span className="text-charcoal-soft font-normal">(optional)</span>
              </label>
              {/* Intentionally type="text" + inputMode="email" rather than type="email".
              Native HTML5 type="email" validation blocks form submission on invalid
              input BEFORE our React handler runs, which would swallow our inline
              error message and leave the founder without feedback. inputMode="email"
              still surfaces the email keyboard on mobile. */}
              <Input
                id="reply-to"
                type="text"
                inputMode="email"
                value={replyTo}
                onChange={(e) => {
                  setReplyTo(e.target.value);
                  if (replyToError) validateReplyTo(e.target.value);
                }}
                placeholder="founder@acme.io"
                aria-label="Reply-to address"
                aria-describedby={replyToError ? 'reply-to-error' : 'reply-to-help'}
                autoComplete="email"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                className="font-mono h-11 md:h-10"
              />
              {replyToError ? (
                <p id="reply-to-error" className="mt-1 text-xs text-rust" role="alert">
                  {replyToError}
                </p>
              ) : (
                <p id="reply-to-help" className="mt-1 text-xs text-charcoal-soft">
                  Where customer replies should land. Leave blank to route replies through us — the
                  AI will tone-classify them and auto-pause negative threads.
                </p>
              )}
            </div>
          </>
        )}

        <p className="text-xs text-charcoal-soft">
          Use your company domain (e.g. <span className="font-mono">acme.io</span>).
          {effectiveShowSenderFields && (
            <>
              {' '}
              Common prefixes: <span className="font-mono">hello</span>,{' '}
              <span className="font-mono">team</span>, <span className="font-mono">support</span>,
              or your first name.
            </>
          )}
        </p>

        {apiError && (
          <p className="text-sm text-rust" role="alert">
            {apiError}
          </p>
        )}

        <footer className="flex items-center pt-6 mt-8 border-t-[1.5px] border-line">
          <div className="ml-auto flex gap-3 items-center">
            <Button
              variant="orange"
              size="touch"
              type="submit"
              disabled={submitting}
              aria-label={embedded ? 'Register domain' : 'Register domain and continue'}
            >
              {submitting ? 'Registering…' : embedded ? 'Register domain' : 'Save & continue →'}
            </Button>
          </div>
        </footer>
      </form>
    </div>
  );
}
