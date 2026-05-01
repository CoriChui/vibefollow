// Analytics route — mid-century redesign. Data hooks unchanged.
import { useEffect, useState } from 'react';
import { DateTime } from 'luxon';
import { getMonthlyUsage, type MonthlyUsage } from '@/lib/usage-client';
import { formatInClientZone } from '@/lib/date-utils';
import { Card } from '@/components/ui/card';
import { SectionHead } from '@/components/ui/section-head';
import { StatBlock } from '@/components/ui/stat-block';
import { Eyebrow } from '@/components/ui/eyebrow';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';
const CLIENT_TZ = 'UTC';

interface MetricCardProps {
  label: string;
  value: React.ReactNode;
  sub?: string;
}

function MetricCard({ label, value, sub }: MetricCardProps) {
  return (
    <Card variant="paper" className="p-6 space-y-2">
      <Eyebrow tone="teal" prefix="none" className="text-[10px]">
        {label}
      </Eyebrow>
      <div
        className="font-serif font-bold text-teal-deep leading-none [font-variation-settings:'opsz'_48,'SOFT'_0]"
        style={{ fontSize: '48px' }}
        aria-label={`${label}: ${typeof value === 'string' ? value : ''}`}
      >
        {value}
      </div>
      {sub && <p className="text-[12px] text-charcoal-soft">{sub}</p>}
    </Card>
  );
}

export function Analytics() {
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  const [usage, setUsage] = useState<MonthlyUsage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!projectId) {
      setLoading(false);
      setError('No active project selected. Go to Projects and select one.');
      return;
    }

    getMonthlyUsage(projectId)
      .then((data) => {
        setUsage(data);
        setError(null);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load usage data');
      })
      .finally(() => {
        setLoading(false);
      });
  }, [projectId]);

  if (loading) {
    return (
      <div className="py-12 px-8 flex items-center justify-center">
        <p className="text-sm text-charcoal-soft font-mono">Loading analytics…</p>
      </div>
    );
  }

  const safeNum = (n: number | undefined | null) =>
    typeof n === 'number' && Number.isFinite(n) ? n : 0;

  return (
    <div className="py-12 px-8 lg:px-12 space-y-10 max-w-[1280px]">
      <SectionHead
        eyebrow="§ 04 — Analytics"
        heading={
          <>
            Month-to-date <em>performance</em>.
          </>
        }
        sub={usage ? `Reporting period: ${usage.yearMonth}.` : undefined}
      />

      {error && (
        <p className="text-sm text-rust" role="alert">
          {error}
        </p>
      )}

      {/* Hero stat row */}
      {usage && (
        <div className="flex gap-10 py-6 border-y-[1.5px] border-line">
          <StatBlock value={safeNum(usage.emailsSent).toLocaleString()} label="Emails sent · MTD" />
          <StatBlock
            value={safeNum(usage.draftsQueued).toLocaleString()}
            label="Drafts queued · MTD"
          />
          <StatBlock
            value={safeNum(usage.repliesReceived).toLocaleString()}
            label="Replies received · MTD"
          />
          {/* Pipeline influenced — not in API; render dash */}
          <StatBlock value="—" label="Pipeline influenced" />
        </div>
      )}

      {/* Metric cards grid */}
      {usage && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <MetricCard
            label="Emails sent (MTD)"
            value={safeNum(usage.emailsSent).toLocaleString()}
          />
          <MetricCard
            label="Drafts queued (MTD)"
            value={safeNum(usage.draftsQueued).toLocaleString()}
          />
          <MetricCard
            label="Replies received (MTD)"
            value={safeNum(usage.repliesReceived).toLocaleString()}
          />
        </div>
      )}

      {usage?.recomputedAt && (
        <p className="text-xs text-charcoal-soft font-mono">
          Last updated:{' '}
          {formatInClientZone(DateTime.fromISO(usage.recomputedAt, { zone: 'UTC' }), CLIENT_TZ)}
        </p>
      )}
    </div>
  );
}
