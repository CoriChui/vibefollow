/**
 * ConciergeBanner — the dismissible top-of-dashboard banner that
 * walks the founder through every step they need to clear before
 * autopilot can send a real email.
 *
 * Replaces the prior decorative 4-step list with a LIVE-ticking
 * checklist computed from data the dashboard already has loaded.
 * Steps tick to ✓ as the underlying server-side milestones complete;
 * the first incomplete step is highlighted as the "next thing to do."
 *
 * Milestones, in the order autopilot actually requires them:
 *
 *   1. First event received   ← `firstEventReceivedAt` on the project
 *   2. Sending domain verified ← `Domain.dkimVerified === true`
 *   3. First draft generated  ← any Draft row exists
 *   4. First draft sent       ← any Draft with sentAt !== null
 *
 *   pre_complete  → checklist with current progress, "Open assistant" CTA
 *   all_complete  → "You're live" celebration with mic CTA
 *
 * Dismissal is per-founder, per-project, stored under
 * `arm.concierge.banner.dismissed.{projectId}` in localStorage. The
 * checklist persists across renders even after dismissal of the
 * celebration card — the founder can re-summon it by clicking any
 * incomplete step from the activity feed (future enhancement).
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useChatLauncher } from '@/lib/chat-launcher';
import { MicIcon } from '@/components/ui/mic-icon';
import type { ConciergeProjectState } from '@/lib/auth-client';
import { Card } from '@/components/ui/card';
import { Eyebrow } from '@/components/ui/eyebrow';

interface Props {
  projectId: string;
  conciergeState: ConciergeProjectState | null;
  /** Optional: name of the most recent event for the celebration banner. */
  recentEventName?: string;
  /**
   * DKIM-verification state for the project's sending domain. `true` when
   * the founder has added the two DNS records and Postmark has confirmed
   * them. `false` for unverified domains. `null` when the dashboard hasn't
   * fetched yet, or when no Domain row exists — both treated as "not yet
   * verified" for checklist purposes.
   */
  domainVerified?: boolean | null;
  /** True once any Draft row exists for this project. */
  hasDraft?: boolean;
  /** True once any Draft has a non-null `sentAt` (auto_sent or approved-sent). */
  hasSend?: boolean;
  /**
   * When true, the parent is still loading the data that feeds the
   * checklist (drafts list, domain, concierge state). The banner
   * renders NOTHING in that window unless the sticky-completion flag
   * for this project says all four milestones were already cleared on
   * a prior visit — in which case we paint the celebration card
   * immediately and skip the loading gap. Prevents the founder UX
   * 2026-05-26 flash (banner shows "1 of 4 complete" for ~1s then
   * snaps to "First event received" celebration).
   */
  dataLoading?: boolean;
}

function dismissalKey(projectId: string): string {
  return `arm.concierge.banner.dismissed.${projectId}`;
}

function readDismissed(projectId: string): boolean {
  try {
    return localStorage.getItem(dismissalKey(projectId)) === 'true';
  } catch {
    // jsdom / private-mode degraded path — default to "not dismissed"
    return false;
  }
}

function writeDismissed(projectId: string): void {
  try {
    localStorage.setItem(dismissalKey(projectId), 'true');
  } catch {
    // localStorage unavailable; the banner just persists for this session.
  }
}

/**
 * Sticky "all four milestones cleared" flag. Once a project reaches
 * the celebration state once, we remember it so subsequent visits
 * paint the celebration immediately on first render — no flicker
 * through the checklist while the dashboard's fetches are in flight.
 */
function allCompleteKey(projectId: string): string {
  return `arm.concierge.allComplete.${projectId}`;
}

function readStickyAllComplete(projectId: string): boolean {
  try {
    return localStorage.getItem(allCompleteKey(projectId)) === 'true';
  } catch {
    return false;
  }
}

function writeStickyAllComplete(projectId: string): void {
  try {
    localStorage.setItem(allCompleteKey(projectId), 'true');
  } catch {
    // Non-fatal — the celebration card will still render via the
    // live-data path; we just won't get the no-flash optimization
    // on the next visit.
  }
}

interface ChecklistStep {
  /** Stable key for React + analytics. */
  key: 'first_event' | 'domain_verified' | 'first_draft' | 'first_send';
  /** Imperative one-liner the founder sees on the row. */
  label: string;
  /** Whether the underlying milestone has fired. */
  done: boolean;
  /** Prompt fed to the assistant when the row's "Do this" button is clicked. */
  assistantPrompt: string;
}

export function ConciergeBanner({
  projectId,
  conciergeState,
  recentEventName,
  domainVerified,
  hasDraft,
  hasSend,
  dataLoading = false,
}: Props) {
  const [dismissed, setDismissed] = useState(() => readDismissed(projectId));
  // Sticky-completion: seeded from localStorage so a returning founder
  // with all four steps already done sees the celebration card on the
  // first paint, not after a 500ms-ish flash through the checklist.
  // Flipped to true (and persisted) the first time live data shows
  // allComplete during this mount.
  const [stickyAllComplete, setStickyAllComplete] = useState(() =>
    readStickyAllComplete(projectId),
  );
  const { openChat, submit } = useChatLauncher();

  const handleDismiss = useCallback(() => {
    writeDismissed(projectId);
    setDismissed(true);
  }, [projectId]);

  const conciergeStateKind = conciergeState?.state ?? 'active';

  // ── Compute the live checklist ──────────────────────────────────────
  // `firstEvent` is authoritative from the server's
  // `Project.firstEventReceivedAt`. The remaining steps come from data
  // the dashboard already loaded (drafts list + email-domain fetch); we
  // accept them as props so this component stays presentational.
  const firstEventDone =
    conciergeState?.state === 'first_event_seen' || conciergeState?.state === 'active';
  const domainDone = domainVerified === true;
  const draftDone = hasDraft === true;
  const sendDone = hasSend === true;

  const steps: readonly ChecklistStep[] = useMemo(
    () => [
      {
        key: 'first_event',
        label: 'Send your first event from your backend',
        done: firstEventDone,
        assistantPrompt: 'Show me a curl snippet for my first event.',
      },
      {
        key: 'domain_verified',
        label: 'Verify your sending domain (DKIM)',
        done: domainDone,
        assistantPrompt: 'Walk me through verifying my sending domain.',
      },
      {
        key: 'first_draft',
        label: 'Wait for the AI to draft its first follow-up',
        done: draftDone,
        assistantPrompt: 'When will the AI draft its first email for me?',
      },
      {
        key: 'first_send',
        label: 'Approve or auto-send your first draft',
        done: sendDone,
        assistantPrompt: 'How does auto-send work, and what gates it?',
      },
    ],
    [firstEventDone, domainDone, draftDone, sendDone],
  );

  const allComplete = steps.every((s) => s.done);
  const activeStep = steps.find((s) => !s.done) ?? null;
  const completedCount = steps.filter((s) => s.done).length;

  // Persist sticky-completion the moment live data confirms all four
  // steps. Future mounts of this banner for this project read the
  // sticky flag in their initial state and skip straight to the
  // celebration card without flashing the checklist.
  useEffect(() => {
    if (allComplete && !stickyAllComplete) {
      writeStickyAllComplete(projectId);
      setStickyAllComplete(true);
    }
  }, [allComplete, stickyAllComplete, projectId]);

  // Effective completion: live OR sticky. The sticky branch carries
  // the no-flash case (subsequent visits on a project that's already
  // through the wizard).
  const effectiveAllComplete = allComplete || stickyAllComplete;

  // Hide entirely when:
  //   - the founder dismissed the banner
  //   - we don't have a concierge state yet AND we haven't seen
  //     all-complete before (sticky bypasses the conciergeState gate
  //     since it already proves the founder reached completion)
  if (dismissed) {
    return null;
  }
  if (conciergeState === null && !stickyAllComplete) {
    return null;
  }
  // Treat the legacy `state === 'active'` (set on projects pre-2026-05-21
  // before firstEventReceivedAt was tracked) as "everything cleared" —
  // don't pester founders who've been running for months.
  if (conciergeStateKind === 'active' && firstEventDone) {
    return null;
  }
  // Gate the checklist render on the parent's loading signal so the
  // banner doesn't flash a partial checklist (founder UX 2026-05-26:
  // "1 of 4 complete" appeared for ~1s then snapped to the
  // celebration card). Sticky-complete short-circuits the gate so a
  // returning founder still sees the celebration immediately.
  if (dataLoading && !effectiveAllComplete) {
    return null;
  }

  if (!effectiveAllComplete) {
    // No dismiss button + no right-side CTA on the checklist variant:
    //
    //   - The banner self-retires once `allComplete` flips, so a manual
    //     dismiss before that point is a foot-gun (the founder loses
    //     the only surface telling them what to do next).
    //   - The active row already carries an inline "Do this →" that
    //     submits the step-specific assistant prompt — the right-side
    //     "Open assistant" was a duplicate of that with the same payload.
    return (
      <Card
        variant="paper"
        className="p-4 md:p-5 border-rust/40 bg-rust/[0.04] relative"
        role="region"
        aria-label={`Onboarding checklist: ${completedCount} of ${steps.length} steps complete`}
      >
        <div className="min-w-0">
          <Eyebrow tone="rust" prefix="arrow">
            {completedCount} of {steps.length} complete
          </Eyebrow>
          <h2 className="font-serif font-black text-[18px] md:text-[22px] tracking-[-0.02em] text-charcoal mt-1">
            {activeStep ? <>Next: {activeStep.label.toLowerCase()}.</> : 'Almost there.'}
          </h2>
          <ol className="mt-3 space-y-1.5" aria-label="Onboarding checklist">
            {steps.map((step) => {
              const isActive = !step.done && step === activeStep;
              return (
                <li
                  key={step.key}
                  data-testid={`concierge-step-${step.key}`}
                  data-step-done={step.done}
                  data-step-active={isActive}
                  className={`flex items-center gap-3 text-[13px] ${
                    step.done ? 'text-charcoal-soft' : 'text-charcoal'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`flex-none grid place-items-center w-5 h-5 rounded-full text-[11px] font-mono font-bold ${
                      step.done
                        ? 'bg-teal-deep text-cream'
                        : isActive
                          ? 'border-[1.5px] border-rust text-rust'
                          : 'border-[1.5px] border-charcoal-soft/40 text-charcoal-soft'
                    }`}
                  >
                    {step.done ? '✓' : '•'}
                  </span>
                  <span className={step.done ? 'line-through decoration-charcoal-soft/60' : ''}>
                    {step.label}
                  </span>
                  {isActive && (
                    <button
                      type="button"
                      onClick={() => {
                        openChat();
                        void submit(step.assistantPrompt);
                      }}
                      className="ml-auto font-mono text-[10px] uppercase tracking-[0.12em] text-rust hover:text-rust/80 transition-colors"
                    >
                      Do this →
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      </Card>
    );
  }

  // All milestones cleared — celebration card. Lingers until dismissed.
  return (
    <Card
      variant="paper"
      className="p-5 md:p-6 border-teal-deep/40 bg-teal/[0.06] relative"
      role="region"
      aria-label="Concierge: first event received"
    >
      <DismissButton onClick={handleDismiss} label="Dismiss the celebration banner" />
      <div className="flex flex-col lg:flex-row lg:items-center gap-5">
        <div className="flex-1 min-w-0">
          <Eyebrow tone="teal" prefix="rule">
            You’re live
          </Eyebrow>
          <h2 className="font-serif font-black text-[22px] md:text-[26px] tracking-[-0.02em] text-charcoal mt-1">
            <span className="inline-flex items-center gap-2">
              <span aria-hidden="true" className="text-teal-deep">
                ✓
              </span>
              <span>
                First event received{recentEventName ? ` from ` : ''}
                {recentEventName && (
                  <em className="font-fraunces-display-soft italic text-teal-deep">
                    {recentEventName}
                  </em>
                )}
                .
              </span>
            </span>
          </h2>
          <p className="text-[13px] text-charcoal-soft mt-2 max-w-[640px]">
            Autopilot is now armed for this project. Try voicing your first campaign — the AI will
            pick the audience, draft the steps, and wait for your approval.
          </p>
        </div>
        <div className="flex-none">
          <button
            type="button"
            onClick={() => {
              // Reuse the hero mic affordance — opens the assistant. The
              // founder lands in the same place they would from the hero
              // card, just one click closer.
              openChat();
              handleDismiss();
            }}
            className="w-full md:w-auto inline-flex items-center gap-2 px-5 py-3 border-[1.5px] border-charcoal bg-rust text-cream rounded-pill text-sm font-mono uppercase tracking-[0.12em] hover:bg-rust/90 transition-colors"
          >
            <MicIcon className="w-4 h-4" />
            <span>Voice your first campaign →</span>
          </button>
        </div>
      </div>
    </Card>
  );
}

function DismissButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="absolute top-3 right-3 w-7 h-7 grid place-items-center rounded-full text-charcoal-soft hover:bg-cream-warm hover:text-charcoal transition-colors"
    >
      <span aria-hidden="true">✕</span>
    </button>
  );
}
