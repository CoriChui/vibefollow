// Analytics route — monthly usage rollup cards.
import { useEffect, useState } from 'react';
import { DateTime } from 'luxon';
import { getMonthlyUsage, type MonthlyUsage } from '@/lib/usage-client';
import { formatInClientZone } from '@/lib/date-utils';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';
const CLIENT_TZ = 'UTC';

interface CounterCardProps {
  title: string;
  value: number;
}

function CounterCard({ title, value }: CounterCardProps) {
  // Defensive: backend may legitimately return null/undefined for a counter on
  // edge-case responses (e.g. a synthetic zero rollup mid-rollout). Render 0
  // rather than crashing with `Cannot read properties of undefined`.
  const safeValue = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium text-gray-500">{title}</CardTitle>
      </CardHeader>
      <CardContent className="pt-0">
        <p className="text-3xl font-bold text-gray-900" aria-label={`${title}: ${safeValue}`}>
          {safeValue.toLocaleString()}
        </p>
      </CardContent>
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
      <div className="min-h-screen bg-gray-50 py-8 px-6 flex items-center justify-center">
        <p className="text-sm text-gray-500">Loading analytics…</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 py-8 px-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">Analytics</h1>
          <p className="mt-1 text-sm text-gray-500">
            Month-to-date usage for {usage?.yearMonth ?? '—'}.
          </p>
        </div>

        {error && (
          <p className="text-sm text-red-600" role="alert">
            {error}
          </p>
        )}

        {usage && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <CounterCard title="Emails sent (MTD)" value={usage.emailsSent} />
              <CounterCard title="Drafts queued (MTD)" value={usage.draftsQueued} />
              <CounterCard title="Replies received (MTD)" value={usage.repliesReceived} />
            </div>

            {usage.recomputedAt && (
              <p className="text-xs text-gray-400">
                Last updated:{' '}
                {formatInClientZone(
                  DateTime.fromISO(usage.recomputedAt, { zone: 'UTC' }),
                  CLIENT_TZ,
                )}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
