/**
 * ConciergeBanner — the dismissible top-of-dashboard banner that
 * guides founders through their first event wiring and celebrates
 * the moment events start flowing.
 *
 * State machine (matches the spec's M2 table; see
 * `.planning/2026-05-21-chat-first-onboarding-design.md` §3):
 *
 *   pre_event           → "Get your first event in" — 4-step checklist
 *                         + "Open assistant" CTA
 *   first_event_seen    → "First event received from <name>. You're
 *                         live." + "Voice your first campaign →" CTA
 *   active              → renders nothing
 *
 * Dismissal is per-founder, per-project, stored under
 * `arm.concierge.banner.dismissed.{projectId}` in localStorage. No
 * server-side dismissal endpoint is needed in M2 — the server only
 * tracks `firstEventReceivedAt` and lets each device decide whether
 * to show the banner.
 */

import { useCallback, useMemo, useState } from 'react';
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

export function ConciergeBanner({ projectId, conciergeState, recentEventName }: Props) {
  const [dismissed, setDismissed] = useState(() => readDismissed(projectId));
  const { openChat, submit } = useChatLauncher();

  const handleDismiss = useCallback(() => {
    writeDismissed(projectId);
    setDismissed(true);
  }, [projectId]);

  const state = conciergeState?.state ?? 'active';

  // Memoise so the four-step checklist isn't rebuilt on every render.
  const PRE_EVENT_STEPS = useMemo(
    () => [
      { label: 'Copy the curl snippet for your first event', glyph: '①' },
      { label: 'Paste it into your backend and fire one call', glyph: '②' },
      { label: 'Watch this banner flip when the event lands', glyph: '③' },
      { label: 'Voice a campaign once you’re live', glyph: '④' },
    ],
    [],
  );

  if (dismissed || state === 'active' || conciergeState === null) {
    return null;
  }

  if (state === 'pre_event') {
    return (
      <Card
        variant="paper"
        className="p-5 md:p-6 border-rust/40 bg-rust/[0.04] relative"
        role="region"
        aria-label="Concierge: get your first event in"
      >
        <DismissButton onClick={handleDismiss} label="Dismiss the first-event banner" />
        <div className="flex flex-col lg:flex-row lg:items-center gap-5">
          <div className="flex-1 min-w-0">
            <Eyebrow tone="rust" prefix="arrow">
              First step
            </Eyebrow>
            <h2 className="font-serif font-black text-[22px] md:text-[26px] tracking-[-0.02em] text-charcoal mt-1">
              Get your first event in.
            </h2>
            <p className="text-[13px] text-charcoal-soft mt-2 max-w-[640px]">
              Events from your backend tell the AI who needs a follow-up. Send your first one and
              this banner will flip into the celebration card below.
            </p>
            <ol
              className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2"
              aria-label="Setup checklist"
            >
              {PRE_EVENT_STEPS.map((step) => (
                <li key={step.label} className="flex items-start gap-2 text-[13px] text-charcoal">
                  <span aria-hidden="true" className="flex-none w-5 text-rust font-mono font-bold">
                    {step.glyph}
                  </span>
                  <span>{step.label}</span>
                </li>
              ))}
            </ol>
          </div>
          <div className="flex-none">
            <button
              type="button"
              onClick={() => {
                openChat();
                void submit('Show me a curl snippet for my first event.');
              }}
              className="w-full md:w-auto px-5 py-3 border-[1.5px] border-charcoal bg-charcoal text-cream rounded-pill text-sm font-mono uppercase tracking-[0.12em] hover:bg-charcoal/90 transition-colors"
            >
              Open assistant →
            </button>
          </div>
        </div>
      </Card>
    );
  }

  // first_event_seen — celebration card. Lingers 7 days, dismissible.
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
