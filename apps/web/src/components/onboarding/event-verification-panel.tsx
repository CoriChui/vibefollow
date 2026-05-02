import { useEffect, useRef, useState } from 'react';
import { Eyebrow } from '@/components/ui/eyebrow';
import { listRecentEvents, type RecentEvent } from '@/lib/onboarding-events-client';

// ── Props ─────────────────────────────────────────────────────────────────────

export interface EventVerificationPanelProps {
  projectId: string;
  apiKey?: string;
  pollIntervalMs?: number;
  onSignupSeen?: () => void;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const s = Math.floor(diff / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  return `${Math.floor(m / 60)}h ago`;
}

function StatusIcon({ status }: { status: RecentEvent['matchStatus'] }) {
  if (status === 'standard') {
    return (
      <span aria-label="standard event" className="text-teal-deep font-bold">
        ✓
      </span>
    );
  }
  if (status === 'near-miss') {
    return (
      <span aria-label="near-miss event" className="text-mustard font-bold">
        ⚠
      </span>
    );
  }
  return (
    <span aria-label="custom event" className="text-charcoal-soft">
      ⚪
    </span>
  );
}

// ── Component ─────────────────────────────────────────────────────────────────

export function EventVerificationPanel({
  projectId,
  apiKey,
  pollIntervalMs = 2000,
  onSignupSeen,
}: EventVerificationPanelProps) {
  const [events, setEvents] = useState<RecentEvent[]>([]);
  const [signupVerified, setSignupVerified] = useState(false);
  const onSignupSeenRef = useRef(onSignupSeen);
  onSignupSeenRef.current = onSignupSeen;

  useEffect(() => {
    let cancelled = false;

    async function poll() {
      try {
        const latest = await listRecentEvents(projectId, 20);
        if (cancelled) return;
        setEvents(latest);

        const hasSignup = latest.some(
          (e) => e.name === 'user_signed_up' && e.matchStatus === 'standard',
        );
        if (hasSignup) {
          setSignupVerified(true);
          onSignupSeenRef.current?.();
        }
      } catch {
        // Ignore transient network errors; panel will retry on next tick
      }
    }

    void poll();
    const id = setInterval(() => void poll(), pollIntervalMs);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [projectId, pollIntervalMs]);

  // ── Curl example snippet ────────────────────────────────────────────────────

  const curlExample = `curl -X POST ${typeof window !== 'undefined' ? window.location.origin : 'https://api.aifollowups.com'}/api/v1/events \\
  -H "Authorization: Bearer ${apiKey ?? '<your-api-key>'}" \\
  -H "Content-Type: application/json" \\
  -d '{"external_user_id":"test_user","name":"user_signed_up","properties":{"plan":"trial"}}'`;

  return (
    <div
      className="border border-line rounded-card p-5 space-y-4"
      data-testid="event-verification-panel"
    >
      {/* Header */}
      <div>
        <Eyebrow tone="rust" prefix="arrow" className="mb-2">
          Live event verification
        </Eyebrow>
        {signupVerified ? (
          <p className="text-teal-deep text-sm font-medium" data-testid="signup-verified-message">
            ✓ Signup verified — you&apos;re good to go.
          </p>
        ) : (
          <p
            className="text-fraunces text-[18px] font-black leading-tight"
            data-testid="panel-subtitle"
          >
            We&apos;ll show you what we receive
          </p>
        )}
      </div>

      {/* Explanation */}
      <p className="text-charcoal-soft text-sm">
        Trigger an event from your backend (or via curl, see below) — we&apos;ll show{' '}
        <span className="text-teal-deep font-bold">✓</span> green for standard events,{' '}
        <span className="text-mustard font-bold">⚠</span> yellow for misspelled-looking ones, and{' '}
        <span className="text-charcoal-soft">⚪</span> for custom events.
      </p>

      {/* Curl example */}
      <details className="text-xs">
        <summary className="cursor-pointer text-charcoal-soft hover:text-charcoal font-mono">
          Show curl example
        </summary>
        <pre className="mt-2 bg-paper border border-line rounded-card p-3 overflow-x-auto font-mono text-charcoal whitespace-pre-wrap break-all">
          {curlExample}
        </pre>
      </details>

      {/* Event list */}
      {events.length === 0 ? (
        <p className="text-charcoal-soft text-sm italic" data-testid="empty-state">
          Waiting for first event… run a test from your backend.
        </p>
      ) : (
        <ul className="space-y-2 max-h-72 overflow-y-auto" data-testid="event-list">
          {events.map((event) => (
            <li
              key={event.id}
              className="flex flex-col gap-0.5 border-b border-line pb-2 last:border-0"
              data-testid={`event-row-${event.matchStatus}`}
            >
              <div className="flex items-center gap-2">
                <StatusIcon status={event.matchStatus} />
                <span className="font-mono text-sm text-charcoal">{event.name}</span>
                <span className="ml-auto text-xs text-charcoal-soft font-mono">
                  {event.userId} · {relativeTime(event.receivedAt)}
                </span>
              </div>
              {event.matchStatus === 'near-miss' && event.nearMissTo && (
                <p className="text-xs text-rust ml-5" data-testid="near-miss-hint">
                  Looks like a misspelled standard event — rename to{' '}
                  <code className="font-mono">{event.nearMissTo}</code> in your backend, or use the
                  SDK&apos;s{' '}
                  <code className="font-mono">arm.users.{snakeToCamel(event.nearMissTo)}(...)</code>
                  .
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Convert a snake_case standard event name to the SDK camelCase method name. */
function snakeToCamel(name: string): string {
  return name.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
}
