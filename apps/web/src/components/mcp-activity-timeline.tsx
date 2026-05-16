import { useEffect, useRef, useState } from 'react';
import { DateTime } from 'luxon';
import { Card } from '@/components/ui/card';
import { Pill } from '@/components/ui/badge';
import { Eyebrow } from '@/components/ui/eyebrow';
import { listAgentActions, type AgentAction } from '@/lib/api';

const POLL_INTERVAL_MS = 30_000;

function relativeTime(iso: string): string {
  const dt = DateTime.fromISO(iso);
  if (!dt.isValid) return iso;
  return dt.toRelative() ?? iso;
}

type StatusVariant = 'approved' | 'pending' | 'skipped';

function statusVariant(status: string): StatusVariant {
  switch (status) {
    case 'executed':
    case 'confirmed':
      return 'approved';
    case 'pending':
      return 'pending';
    default:
      return 'skipped';
  }
}

function statusLabel(status: string): string {
  switch (status) {
    case 'executed':
      return 'executed';
    case 'confirmed':
      return 'confirmed';
    case 'failed':
      return 'failed';
    case 'rolled_back':
      return 'rolled back';
    default:
      return status;
  }
}

export function ClaudeActivityTimeline({ projectId }: { projectId: string }) {
  const [actions, setActions] = useState<AgentAction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function fetchActions() {
      try {
        const { actions: fetched } = await listAgentActions(projectId, {
          surface: 'mcp_stdio',
          limit: 50,
        });
        if (!cancelled) {
          setActions(fetched);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load activity');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void fetchActions();

    intervalRef.current = setInterval(() => {
      void fetchActions();
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, [projectId]);

  return (
    <Card variant="paper" className="p-8 lg:p-10 space-y-7">
      <div className="space-y-1">
        <Eyebrow tone="rust" prefix="arrow">
          Claude activity
        </Eyebrow>
        <h2 className="font-serif font-bold text-[20px] text-charcoal [font-variation-settings:'opsz'_20,'SOFT'_50]">
          Claude activity timeline
        </h2>
        <p className="text-[13px] text-charcoal-soft leading-[1.55]">
          Audit log of MCP tool calls made by Claude. Refreshes every 30 seconds.
        </p>
      </div>

      {loading && <p className="text-sm text-charcoal-soft font-mono">Loading activity…</p>}

      {error && (
        <p className="text-sm text-rust" role="alert">
          {error}
        </p>
      )}

      {!loading && !error && actions.length === 0 && (
        <p className="text-sm text-charcoal-soft font-mono" aria-label="No Claude activity yet">
          No Claude activity yet. Issue an MCP key to get started.
        </p>
      )}

      {!loading && !error && actions.length > 0 && (
        <div className="border-[1.5px] border-line rounded-card overflow-hidden">
          <div
            className="grid px-5 py-2.5 bg-cream-warm border-b-[1.5px] border-line text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft"
            style={{ gridTemplateColumns: '1fr 140px 100px 120px 100px' }}
          >
            <span>Tool</span>
            <span>Key</span>
            <span>Status</span>
            <span>IP</span>
            <span>Time</span>
          </div>
          {actions.map((action) => (
            <div
              key={action.id}
              className="grid items-center px-5 py-3 border-b-[1.5px] border-line last:border-b-0 hover:bg-cream"
              style={{ gridTemplateColumns: '1fr 140px 100px 120px 100px' }}
            >
              <span
                className="font-mono text-[13px] text-charcoal truncate"
                title={action.toolName}
              >
                {action.toolName}
              </span>
              <span
                className="font-mono text-[12px] text-charcoal-soft truncate"
                title={action.apiKeyName}
              >
                {action.apiKeyName}
              </span>
              <span>
                <Pill variant={statusVariant(action.status)} className="text-[10px]">
                  {statusLabel(action.status)}
                </Pill>
              </span>
              <span className="font-mono text-[12px] text-charcoal-soft truncate">
                {action.ipAddress ?? '—'}
              </span>
              <span
                className="font-mono text-[12px] text-charcoal-soft truncate"
                title={action.createdAt}
              >
                {relativeTime(action.createdAt)}
              </span>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
