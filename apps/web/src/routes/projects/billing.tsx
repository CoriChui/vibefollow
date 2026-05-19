/**
 * Founder billing page — one founder-level plan header (active nurtured users
 * pooled across projects, tier limit, cancel button) plus a per-project
 * usage breakdown table.
 *
 * Phase 2.5: subscription is founder-scoped. A single founder pays once for
 * a tier and that tier governs all their projects (with a pooled user cap
 * and a per-tier project-count cap).
 */

import { useEffect, useState } from 'react';
import { getBillingOverview, cancelSubscription, type BillingOverview } from '../../lib/api';

function planLabel(plan: BillingOverview['founder']['plan']): string {
  return plan === 'trial' ? 'Free trial' : plan[0].toUpperCase() + plan.slice(1);
}

export function Billing() {
  const [overview, setOverview] = useState<BillingOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function reload() {
    setError(null);
    void getBillingOverview()
      .then(setOverview)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load'));
  }

  useEffect(() => {
    let cancelled = false;
    void getBillingOverview()
      .then((data) => {
        if (!cancelled) setOverview(data);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleCancel() {
    if (!confirm('Cancel your subscription at the end of the current period?')) return;
    setBusy(true);
    try {
      await cancelSubscription();
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cancel failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-stone-900">Billing</h1>
        <p className="mt-1 text-sm text-stone-600">
          One subscription covers all your projects with a pooled user cap.
        </p>
      </div>

      {error !== null && (
        <div className="mb-4 rounded border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {overview === null && error === null && (
        <div className="rounded border border-stone-200 bg-stone-50 px-4 py-12 text-center text-sm text-stone-500">
          Loading…
        </div>
      )}

      {overview !== null && (
        <>
          {/* Founder header */}
          <div className="mb-6 rounded border border-stone-200 bg-white p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="text-xs uppercase tracking-wide text-stone-500">Plan</div>
                <div className="mt-1 text-2xl font-semibold text-stone-900">
                  {planLabel(overview.founder.plan)}
                </div>
                {overview.founder.plan === 'trial' && overview.founder.trialDaysLeft !== null && (
                  <div className="mt-1 text-sm text-stone-500">
                    {overview.founder.trialDaysLeft > 0
                      ? `${overview.founder.trialDaysLeft} days left in trial`
                      : 'Trial expired'}
                  </div>
                )}
                {overview.founder.cancelAtPeriodEnd && overview.founder.currentPeriodEnd && (
                  <div className="mt-1 text-sm text-amber-700">
                    Cancels at end of period —{' '}
                    {new Date(overview.founder.currentPeriodEnd).toLocaleDateString()}
                  </div>
                )}
              </div>

              <div className="text-right">
                <div className="text-xs uppercase tracking-wide text-stone-500">
                  Active nurtured users this month
                </div>
                <div className="mt-1 text-2xl font-semibold text-stone-900">
                  {overview.founder.activeNurturedUsersTotal.toLocaleString()}
                  {overview.founder.activeNurturedUsersLimit !== null && (
                    <span className="text-stone-400">
                      {' '}
                      / {overview.founder.activeNurturedUsersLimit.toLocaleString()}
                    </span>
                  )}
                </div>
                {overview.founder.usagePercent !== null && (
                  <div className="mt-1 text-xs text-stone-500">
                    {overview.founder.usagePercent}% of plan
                  </div>
                )}
              </div>

              <div className="flex gap-2">
                {overview.founder.plan === 'trial' && (
                  <a
                    href="/pricing"
                    className="inline-block rounded-md bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-800"
                  >
                    Upgrade
                  </a>
                )}
                {overview.founder.plan !== 'trial' && !overview.founder.cancelAtPeriodEnd && (
                  <button
                    onClick={() => void handleCancel()}
                    disabled={busy}
                    className="rounded-md border border-red-300 px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                  >
                    {busy ? 'Cancelling…' : 'Cancel subscription'}
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Per-project usage */}
          {overview.projects.length > 0 && (
            <div className="overflow-hidden rounded border border-stone-200 bg-white">
              <table className="w-full text-sm">
                <thead className="bg-stone-50 text-left text-xs uppercase tracking-wide text-stone-500">
                  <tr>
                    <th className="px-4 py-3 font-medium">Project</th>
                    <th className="px-4 py-3 font-medium">Active nurtured (this month)</th>
                    <th className="px-4 py-3 font-medium">Emails sent</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {overview.projects.map((row) => (
                    <tr key={row.projectId}>
                      <td className="px-4 py-3 font-medium text-stone-900">{row.projectName}</td>
                      <td className="px-4 py-3 text-stone-700">
                        {row.activeNurturedUsers.toLocaleString()}
                      </td>
                      <td className="px-4 py-3 text-stone-700">
                        {row.emailsSent.toLocaleString()}
                      </td>
                      <td className="px-4 py-3 text-stone-600">{row.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {overview.projects.length === 0 && (
            <div className="rounded border border-stone-200 bg-stone-50 px-4 py-12 text-center text-sm text-stone-500">
              No projects yet. Create one to get started.
            </div>
          )}
        </>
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
