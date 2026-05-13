/**
 * InsightsSection — renders the AI's "hot cases" on the dashboard.
 *
 * Replaces the static placeholder. Fetches /projects/:id/insights, hides
 * any kind the founder has dismissed or snoozed (localStorage), and
 * renders the rest as compact cards with one primary action + a dismiss
 * affordance.
 *
 * Dismiss / snooze state is per-browser. We accept the cross-device drift
 * for v1; the alternative (per-founder DB rows) requires a migration and a
 * sync story that doesn't pay off until more than one signal is shipping.
 *
 * Severity drives colour only: `urgent` rows render with a rust accent rail
 * + rust action button; `recommendation` rows use the muted teal pair.
 */

import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { listInsights, type Insight } from '@/lib/insights-client';

const DISMISS_KEY_PREFIX = 'arm.insights.dismissed';
const SNOOZE_KEY_PREFIX = 'arm.insights.snoozed';
const SNOOZE_DURATION_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function isHidden(insight: Insight): boolean {
  const dismissed = localStorage.getItem(`${DISMISS_KEY_PREFIX}.${insight.id}`);
  if (dismissed) return true;
  const snoozed = localStorage.getItem(`${SNOOZE_KEY_PREFIX}.${insight.id}`);
  if (snoozed) {
    const until = Number(snoozed);
    if (Number.isFinite(until) && until > Date.now()) return true;
    localStorage.removeItem(`${SNOOZE_KEY_PREFIX}.${insight.id}`);
  }
  return false;
}

function dismiss(insightId: string): void {
  localStorage.setItem(`${DISMISS_KEY_PREFIX}.${insightId}`, new Date().toISOString());
}

function snooze(insightId: string): void {
  const until = Date.now() + SNOOZE_DURATION_MS;
  localStorage.setItem(`${SNOOZE_KEY_PREFIX}.${insightId}`, String(until));
}

interface Props {
  projectId: string;
}

export function InsightsSection({ projectId }: Props) {
  const [insights, setInsights] = useState<Insight[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Local re-render trigger so dismiss/snooze update the rendered list
  // without a refetch.
  const [hiddenTick, setHiddenTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setInsights(null);
    setError(null);
    void listInsights(projectId)
      .then((data) => {
        if (!cancelled) setInsights(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load insights');
          setInsights([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const visible = (insights ?? []).filter((i) => !isHidden(i));
  const loading = insights === null && !error;

  return (
    <section className="space-y-4" aria-label="Insights">
      <div>
        <div
          className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.22em] text-mustard mb-2"
          data-testid="insights-eyebrow"
        >
          <span className="flex-none w-7 h-[1.5px] bg-mustard" aria-hidden="true" />§ 03 — Insights
        </div>
        <h3 className="font-serif font-bold text-[28px] leading-none tracking-[-0.02em] [&_em]:italic [&_em]:text-orange">
          What the AI <em>flagged.</em>
        </h3>
      </div>

      {loading && (
        <div className="space-y-3" data-testid="insights-loading">
          <Skeleton className="h-[88px] w-full rounded-card" />
        </div>
      )}

      {error && (
        <Card variant="paper" className="p-6">
          <p className="text-[14px] text-rust" role="alert">
            {error}
          </p>
        </Card>
      )}

      {!loading && !error && visible.length === 0 && (
        <Card variant="paper" className="p-6">
          <p className="text-[14px] text-charcoal-soft leading-relaxed">
            Nothing flagged today. The AI is on top of things.
          </p>
        </Card>
      )}

      {visible.length > 0 && (
        <div className="space-y-3" key={hiddenTick}>
          {visible.map((insight) => (
            <InsightCard
              key={insight.id}
              insight={insight}
              onChanged={() => setHiddenTick((n) => n + 1)}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function InsightCard({ insight, onChanged }: { insight: Insight; onChanged: () => void }) {
  const navigate = useNavigate();
  const isUrgent = insight.severity === 'urgent';
  const railClass = isUrgent ? 'border-rust' : 'border-teal-deep';

  function handleAction() {
    if (!insight.action) return;
    if (insight.action.kind === 'route') {
      void navigate(insight.action.route);
    } else {
      // Chat prompts are out of scope for v1 — we don't yet have a programmatic
      // chat-launch surface. Treat as a no-op so the button doesn't break the
      // dashboard if the backend ever returns a chat action.
    }
  }

  return (
    <div
      className={`flex items-start gap-4 rounded-card border-[1.5px] border-line border-l-[3px] ${railClass} bg-paper px-5 py-4`}
      data-testid={`insight-${insight.kind}`}
    >
      <div className="flex-1 min-w-0">
        <p className="font-medium text-[14px] text-charcoal">{insight.title}</p>
        <p className="text-[12px] text-charcoal-soft mt-1 leading-relaxed">{insight.body}</p>
      </div>
      <div className="flex flex-col items-end gap-2 shrink-0">
        {insight.action && insight.action.kind === 'route' && (
          <Button
            type="button"
            variant={isUrgent ? 'primary' : 'default'}
            onClick={handleAction}
            aria-label={insight.action.label}
          >
            {insight.action.label}
          </Button>
        )}
        <div className="flex items-center gap-3 font-mono text-[10px] text-charcoal-soft">
          <button
            type="button"
            className="hover:text-charcoal"
            onClick={() => {
              snooze(insight.id);
              onChanged();
            }}
            aria-label="Snooze for 7 days"
          >
            snooze 7d
          </button>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            className="hover:text-charcoal"
            onClick={() => {
              dismiss(insight.id);
              onChanged();
            }}
            aria-label="Dismiss insight"
          >
            dismiss
          </button>
        </div>
      </div>
    </div>
  );
}
