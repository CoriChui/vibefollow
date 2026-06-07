/**
 * GoLiveStrip — compact single-next-action activation bar.
 *
 * Surfaces the one thing standing between the founder and autopilot going
 * live, progressing through the same four milestones as the ConciergeBanner
 * but collapsed into a single row rather than a full checklist:
 *
 *   connect  → Send your first event
 *   domain   → Verify your sending domain
 *   draft    → Wait for the AI to draft
 *   send     → Approve your first send
 *   done     → You're live (celebration state)
 *
 * `nextStep` is exported as a pure helper so callers can derive the
 * current step without rendering the component (e.g. for analytics or
 * conditional rendering decisions upstream).
 */

import { Link } from 'react-router';
import { Card } from '@/components/ui/card';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Button } from '@/components/ui/button';

export interface Milestones {
  firstEvent: boolean;
  domainVerified: boolean;
  firstDraft: boolean;
  firstSent: boolean;
}

export type StepId = 'connect' | 'domain' | 'draft' | 'send' | 'done';

/**
 * Pure helper — derive the single blocking step from the milestone flags.
 * Mirrors the ordering used by ConciergeBanner's checklist.
 */
export function nextStep(m: Milestones): StepId {
  if (!m.firstEvent) return 'connect';
  if (!m.domainVerified) return 'domain';
  if (!m.firstDraft) return 'draft';
  if (!m.firstSent) return 'send';
  return 'done';
}

// ── Copy ──────────────────────────────────────────────────────────────────

const ORDERED_STEPS: Array<Exclude<StepId, 'done'>> = ['connect', 'domain', 'draft', 'send'];

const STEP_COPY: Record<
  Exclude<StepId, 'done'>,
  {
    title: string;
    hint: string;
    breadcrumb: string;
    action?: { label: string; to: string };
    altAction?: { label: string; to: string };
  }
> = {
  connect: {
    title: 'Connect your app',
    hint: 'Send your first event — wire the SDK, or import a CSV. No code required.',
    breadcrumb: '1. Connect',
    // Self-serve home for the API key + SDK snippet that fires the first
    // event (Settings → Integrations). "Send me a sample" only previews an
    // email — it does not create an event, so this is the real next action.
    action: { label: 'Connect your app →', to: '/projects/settings#integrations' },
    // No-code escape: CSV import synthesizes a user_signed_up event per row,
    // which also advances this step — so a founder who can't wire an SDK is
    // never blocked.
    altAction: { label: 'Import users instead →', to: '/projects/import' },
  },
  domain: {
    title: 'Verify your domain',
    hint: "Send from your own domain — we'll auto-check the DNS.",
    breadcrumb: '2. Domain',
    action: { label: 'Verify your domain →', to: '/projects/settings#sending' },
  },
  draft: {
    title: 'Your AI is drafting',
    hint: 'First emails are being written for your users.',
    breadcrumb: '3. Draft',
  },
  send: {
    title: 'Approve your first send',
    hint: 'Review the queue and let the first emails go.',
    breadcrumb: '4. Send',
  },
};

// ── Component ─────────────────────────────────────────────────────────────

interface GoLiveStripProps {
  milestones: Milestones;
  onSendSample: () => void;
  sendingSample: boolean;
  /** Called when the user dismisses the "You're live" done state. Only rendered in the done state. */
  onDismiss?: () => void;
}

export function GoLiveStrip({
  milestones,
  onSendSample,
  sendingSample,
  onDismiss,
}: GoLiveStripProps) {
  const step = nextStep(milestones);

  // ── Done state ────────────────────────────────────────────────────────
  if (step === 'done') {
    return (
      <Card
        variant="paper"
        className="p-4 md:p-5 border-teal-deep/40 bg-teal/[0.06]"
        role="region"
        aria-label="Go-live status: you're live"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <Eyebrow tone="teal" prefix="rule">
              You&apos;re live
            </Eyebrow>
            <p className="text-[13px] text-charcoal-soft mt-1">Your AI is sending on autopilot.</p>
          </div>
          {onDismiss && (
            <button
              type="button"
              aria-label="Dismiss"
              onClick={onDismiss}
              className="font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft/60 hover:text-charcoal-soft transition-colors shrink-0 mt-0.5"
            >
              Dismiss
            </button>
          )}
        </div>
      </Card>
    );
  }

  // ── Active step ───────────────────────────────────────────────────────
  const copy = STEP_COPY[step];
  const currentIndex = ORDERED_STEPS.indexOf(step);

  return (
    <Card
      variant="paper"
      className="p-4 md:p-5 border-rust/40 bg-rust/[0.04]"
      role="region"
      aria-label="Go-live activation strip"
    >
      {/* Eyebrow + breadcrumb trail */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Eyebrow tone="rust" prefix="arrow">
          Go live
        </Eyebrow>
        {/* Breadcrumb trail — decorative only; screen readers skip this via aria-hidden */}
        <ol className="hidden sm:flex items-center gap-1.5 list-none" aria-hidden="true">
          {ORDERED_STEPS.map((s, i) => {
            const done = i < currentIndex;
            const current = s === step;
            return (
              <li
                key={s}
                className={[
                  'font-mono text-[10px] tracking-wide',
                  done
                    ? 'text-teal-deep'
                    : current
                      ? 'text-charcoal font-semibold'
                      : 'text-charcoal-soft/40',
                ].join(' ')}
              >
                {done ? '✓' : current ? '→' : '○'}{' '}
                <span data-breadcrumb-step>{STEP_COPY[s].breadcrumb}</span>
                {i < ORDERED_STEPS.length - 1 && (
                  <span className="ml-1.5 text-charcoal-soft/30">·</span>
                )}
              </li>
            );
          })}
        </ol>
      </div>

      {/* Current step */}
      <h3 className="font-serif font-black text-[18px] md:text-[22px] tracking-[-0.02em] text-charcoal mt-1">
        {copy.title}
      </h3>
      <p className="text-[13px] text-charcoal-soft mt-0.5">{copy.hint}</p>

      {/* Primary action: the step's self-serve settings home (connect →
          Integrations for the API key/SDK, domain → Sending for registration).
          "Send me a sample" is the secondary fast-aha — it previews an email
          but does not advance the step, so it follows the real action. */}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {copy.action && (
          <Button asChild variant="orange" size="sm">
            <Link to={copy.action.to}>{copy.action.label}</Link>
          </Button>
        )}
        <Button
          type="button"
          variant="default"
          size="sm"
          onClick={onSendSample}
          disabled={sendingSample}
        >
          {sendingSample ? 'Sending…' : 'Send me a sample'}
        </Button>
        {copy.altAction && (
          <Link
            to={copy.altAction.to}
            className="font-mono text-[11px] tracking-wide text-charcoal-soft underline-offset-4 hover:text-charcoal hover:underline transition-colors"
          >
            {copy.altAction.label}
          </Link>
        )}
      </div>
    </Card>
  );
}
