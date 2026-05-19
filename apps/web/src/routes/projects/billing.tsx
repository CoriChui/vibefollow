/**
 * Founder billing-overview page. Lists every project the current founder
 * owns, with their plan, current-month active-nurtured-user count, tier
 * limit, and trial countdown. For projects on a paid plan, surfaces a
 * "Cancel" button that hits POST /api/billing/cancel/:projectId.
 *
 * Phase 2 wiring — Stripe Checkout for upgrades happens via the public
 * /pricing page (which auto-calls /billing/checkout when authed).
 */

import { useEffect, useState } from 'react';
import { getBillingOverview, cancelSubscription, type BillingOverviewRow } from '../../lib/api';

function planLabel(plan: BillingOverviewRow['plan']): string {
  return plan === 'trial' ? 'Free trial' : plan[0].toUpperCase() + plan.slice(1);
}

function statusBadge(row: BillingOverviewRow): { text: string; tone: 'ok' | 'warn' | 'danger' } {
  if (row.plan === 'trial') {
    if (row.trialDaysLeft === null || row.trialDaysLeft <= 0) {
      return { text: 'Trial expired', tone: 'danger' };
    }
    if (row.trialDaysLeft <= 3) {
      return { text: `Trial — ${row.trialDaysLeft}d left`, tone: 'warn' };
    }
    return { text: `Trial — ${row.trialDaysLeft}d left`, tone: 'ok' };
  }
  if (row.usagePercent === null) return { text: 'Active', tone: 'ok' };
  if (row.usagePercent >= 110) return { text: 'Over limit', tone: 'danger' };
  if (row.usagePercent >= 80) return { text: 'Approaching limit', tone: 'warn' };
  return { text: 'Active', tone: 'ok' };
}

export function Billing() {
  const [rows, setRows] = useState<BillingOverviewRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionProjectId, setActionProjectId] = useState<string | null>(null);

  function reload() {
    setError(null);
    void getBillingOverview()
      .then(setRows)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load'));
  }

  useEffect(() => {
    let cancelled = false;
    void getBillingOverview()
      .then((data) => {
        if (!cancelled) setRows(data);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleCancel(projectId: string) {
    if (!confirm('Cancel this subscription at the end of the current period?')) return;
    setActionProjectId(projectId);
    try {
      await cancelSubscription(projectId);
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cancel failed');
    } finally {
      setActionProjectId(null);
    }
  }

  // TODO: handleReactivate (undo cancel) ships when we add the "Subscription
  // ends YYYY-MM-DD — reactivate" banner. The API endpoint already exists.

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-stone-900">Billing</h1>
        <p className="mt-1 text-sm text-stone-600">
          Usage and plan status per project. Self-serve Checkout + cancel are live.
        </p>
      </div>

      {error !== null && (
        <div className="mb-4 rounded border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {rows === null && error === null && (
        <div className="rounded border border-stone-200 bg-stone-50 px-4 py-12 text-center text-sm text-stone-500">
          Loading…
        </div>
      )}

      {rows !== null && rows.length === 0 && (
        <div className="rounded border border-stone-200 bg-stone-50 px-4 py-12 text-center text-sm text-stone-500">
          No projects yet. Create one to get started.
        </div>
      )}

      {rows !== null && rows.length > 0 && (
        <div className="overflow-hidden rounded border border-stone-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-stone-50 text-left text-xs uppercase tracking-wide text-stone-500">
              <tr>
                <th className="px-4 py-3 font-medium">Project</th>
                <th className="px-4 py-3 font-medium">Plan</th>
                <th className="px-4 py-3 font-medium">Active nurtured (this month)</th>
                <th className="px-4 py-3 font-medium">Emails sent</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {rows.map((row) => {
                const badge = statusBadge(row);
                const badgeColor =
                  badge.tone === 'danger'
                    ? 'bg-red-100 text-red-800'
                    : badge.tone === 'warn'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-emerald-100 text-emerald-800';
                const isPaid =
                  row.plan === 'startup' || row.plan === 'growing' || row.plan === 'scale';
                const isBusy = actionProjectId === row.projectId;
                return (
                  <tr key={row.projectId}>
                    <td className="px-4 py-3 font-medium text-stone-900">{row.projectName}</td>
                    <td className="px-4 py-3 text-stone-700">{planLabel(row.plan)}</td>
                    <td className="px-4 py-3 text-stone-700">
                      {row.activeNurturedUsers.toLocaleString()}
                      {row.limit !== null && (
                        <span className="text-stone-400"> / {row.limit.toLocaleString()}</span>
                      )}
                      {row.usagePercent !== null && (
                        <span className="ml-2 text-xs text-stone-500">({row.usagePercent}%)</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-stone-700">{row.emailsSent.toLocaleString()}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${badgeColor}`}
                      >
                        {badge.text}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      {row.plan === 'trial' && (
                        <a
                          href="/pricing"
                          className="text-xs font-medium text-stone-900 underline hover:text-stone-700"
                        >
                          Upgrade
                        </a>
                      )}
                      {isPaid && (
                        <button
                          onClick={() => {
                            void handleCancel(row.projectId);
                          }}
                          disabled={isBusy}
                          className="text-xs font-medium text-red-700 underline hover:text-red-900 disabled:opacity-50"
                        >
                          {isBusy ? 'Cancelling…' : 'Cancel'}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <p className="mt-6 text-xs text-stone-500">
        Need a refund? Email{' '}
        <a className="underline hover:text-stone-700" href="mailto:support@vibefollow.com">
          support@vibefollow.com
        </a>{' '}
        within 30 days of your first invoice — we'll process it the same day.
      </p>
    </div>
  );
}
