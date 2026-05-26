// Editable Sender prefix + Reply-to card shown on the DNS sub-screen so a
// founder past the domain-entry screen (where these fields originally live)
// can still adjust them while waiting for DNS to propagate. Persists via
// updateSettings, mirroring the same validation + RFC 5321 §4.1.2 rules used
// on the entry screen.
//
// Kept as a separate file rather than refactoring screen-domain.tsx to share
// a single component: the entry screen submits these inputs together with
// the domain registration, so the parent owns submit; here the founder needs
// an independent Save button per field-set.

import { useEffect, useState } from 'react';
import { getSettings, updateSettings } from '@/lib/settings-client';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

// Mirrors of the server-side regexes in update-settings.dto.ts. Pre-flight
// validation; the server is the source of truth.
const LOCAL_PART_REGEX = /^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface Props {
  projectId: string;
  /** Domain name to show alongside the prefix (e.g. `aiagent@acme.io`). */
  domainName: string;
}

export function SenderIdentityCard({ projectId, domainName }: Props) {
  const [fromLocalPart, setFromLocalPart] = useState('hello');
  const [replyTo, setReplyTo] = useState('');
  // Snapshots of last-saved values so the Save button only enables on real
  // changes — prevents a no-op PATCH on every render.
  const [savedPrefix, setSavedPrefix] = useState('hello');
  const [savedReplyTo, setSavedReplyTo] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [prefixError, setPrefixError] = useState<string | null>(null);
  const [replyToError, setReplyToError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getSettings(projectId)
      .then((s) => {
        if (cancelled) return;
        const prefix = s.fromLocalPart && s.fromLocalPart.trim() ? s.fromLocalPart : 'hello';
        const rt = s.replyTo && s.replyTo.trim() ? s.replyTo : '';
        setFromLocalPart(prefix);
        setSavedPrefix(prefix);
        setReplyTo(rt);
        setSavedReplyTo(rt);
      })
      .catch(() => {
        // Cold project — defaults apply.
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  function validatePrefix(value: string): boolean {
    const trimmed = value.trim();
    if (!trimmed) {
      setPrefixError('Sender address prefix is required.');
      return false;
    }
    if (trimmed.length > 64) {
      setPrefixError('Max 64 characters.');
      return false;
    }
    if (!LOCAL_PART_REGEX.test(trimmed)) {
      setPrefixError(
        'Lowercase letters, digits, dots, underscores, or dashes only; cannot start/end with a dot.',
      );
      return false;
    }
    setPrefixError(null);
    return true;
  }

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

  const dirty =
    fromLocalPart.trim() !== savedPrefix.trim() || replyTo.trim() !== savedReplyTo.trim();

  async function handleSave() {
    setApiError(null);
    setSaved(false);
    if (!validatePrefix(fromLocalPart)) return;
    if (!validateReplyTo(replyTo)) return;

    const trimmedPrefix = fromLocalPart.trim();
    const trimmedReplyTo = replyTo.trim();
    const patch: { fromLocalPart?: string; replyTo?: string } = {};
    if (trimmedPrefix !== savedPrefix) patch.fromLocalPart = trimmedPrefix;
    if (trimmedReplyTo !== savedReplyTo) patch.replyTo = trimmedReplyTo || undefined;
    if (Object.keys(patch).length === 0) return;

    setSaving(true);
    try {
      await updateSettings(projectId, patch);
      setSavedPrefix(trimmedPrefix);
      setSavedReplyTo(trimmedReplyTo);
      setSaved(true);
    } catch (err) {
      setApiError(
        err instanceof Error
          ? `Couldn't save: ${err.message}`
          : 'Sender details could not be saved.',
      );
    } finally {
      setSaving(false);
    }
  }

  // Match the real card's layout exactly while the initial getSettings fetch
  // is in flight. Skeleton-parity rule (founder feedback 2026-05-26):
  // eyebrow, section heading, and field labels render as real text;
  // only the input values + Save button are skeletonised because the
  // saved-state values are what the backend supplies.
  if (loading) {
    return (
      <section
        aria-busy="true"
        aria-live="polite"
        className="rounded-card border-[1.5px] border-line bg-paper px-5 py-5 space-y-4"
      >
        <div>
          <Eyebrow tone="rust" prefix="none">
            Sender details
          </Eyebrow>
          <h3 className="font-serif text-[18px] text-charcoal mt-1">
            Edit the From address and where replies should land
          </h3>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <span className="block text-sm font-medium text-charcoal mb-1">Sender prefix</span>
            <Skeleton className="h-[36px] w-full rounded-pill" />
            <p className="mt-1 font-mono text-[11px] text-charcoal-soft truncate">
              hello@{domainName}
            </p>
          </div>
          <div>
            <span className="block text-sm font-medium text-charcoal mb-1">
              Reply-to address <span className="text-charcoal-soft font-normal">(optional)</span>
            </span>
            <Skeleton className="h-[36px] w-full rounded-pill" />
            <p className="mt-1 text-xs text-charcoal-soft">
              Blank routes replies through us so the AI can tone-classify them.
            </p>
          </div>
        </div>
        <div className="flex items-center justify-end">
          <Button
            type="button"
            variant="default"
            size="touch"
            disabled
            aria-label="Save sender details"
          >
            Save sender details
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-labelledby="sender-identity-heading"
      className="rounded-card border-[1.5px] border-line bg-paper px-5 py-5 space-y-4"
    >
      <div>
        <Eyebrow tone="rust" prefix="none">
          Sender details
        </Eyebrow>
        <h3 id="sender-identity-heading" className="font-serif text-[18px] text-charcoal mt-1">
          Edit the From address and where replies should land
        </h3>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="sid-prefix" className="block text-sm font-medium text-charcoal mb-1">
            Sender prefix
          </label>
          <div className="flex items-center gap-2">
            <Input
              id="sid-prefix"
              type="text"
              value={fromLocalPart}
              onChange={(e) => {
                const next = e.target.value.toLowerCase();
                setFromLocalPart(next);
                if (prefixError) validatePrefix(next);
                if (saved) setSaved(false);
              }}
              aria-label="Sender address prefix"
              aria-describedby={prefixError ? 'sid-prefix-error' : undefined}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              maxLength={64}
              className="font-mono h-11 md:h-10"
            />
          </div>
          <p className="mt-1 font-mono text-[11px] text-charcoal-soft truncate">
            {fromLocalPart || 'hello'}@{domainName}
          </p>
          {prefixError && (
            <p id="sid-prefix-error" className="mt-1 text-xs text-rust" role="alert">
              {prefixError}
            </p>
          )}
        </div>

        <div>
          <label htmlFor="sid-reply-to" className="block text-sm font-medium text-charcoal mb-1">
            Reply-to address <span className="text-charcoal-soft font-normal">(optional)</span>
          </label>
          {/* type="text" + inputMode="email" — see comment in screen-domain.tsx
              for why we don't use type="email". */}
          <Input
            id="sid-reply-to"
            type="text"
            inputMode="email"
            value={replyTo}
            onChange={(e) => {
              setReplyTo(e.target.value);
              if (replyToError) validateReplyTo(e.target.value);
              if (saved) setSaved(false);
            }}
            placeholder="founder@acme.io"
            aria-label="Reply-to address"
            aria-describedby={replyToError ? 'sid-reply-to-error' : 'sid-reply-to-help'}
            autoComplete="email"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            className="font-mono h-11 md:h-10"
          />
          {replyToError ? (
            <p id="sid-reply-to-error" className="mt-1 text-xs text-rust" role="alert">
              {replyToError}
            </p>
          ) : (
            <p id="sid-reply-to-help" className="mt-1 text-xs text-charcoal-soft">
              Blank routes replies through us so the AI can tone-classify them.
            </p>
          )}
        </div>
      </div>

      {apiError && (
        <p className="text-sm text-rust" role="alert">
          {apiError}
        </p>
      )}

      <div className="flex items-center justify-end gap-3">
        {saved && !dirty && !apiError && (
          <span className="text-xs font-mono uppercase tracking-[0.14em] text-teal-deep">
            Saved
          </span>
        )}
        <Button
          type="button"
          variant="default"
          size="touch"
          onClick={() => {
            void handleSave();
          }}
          disabled={!dirty || saving}
          aria-label="Save sender details"
        >
          {saving ? 'Saving…' : 'Save sender details'}
        </Button>
      </div>
    </section>
  );
}
