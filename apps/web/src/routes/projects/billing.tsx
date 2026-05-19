/**
 * Founder billing-overview page. Lists every project the current founder
 * owns, with their plan, current-month active-nurtured-user count, tier
 * limit, and trial countdown. Powers manual invoicing in Phase 1; auto-
 * upgrade UI ships in Phase 2.
 */

import { useEffect, useState } from 'react';
import { getBillingOverview, type BillingOverviewRow } from '../../lib/api';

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

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-stone-900">Billing</h1>
        <p className="mt-1 text-sm text-stone-600">
          Usage and plan status per project. Invoicing is manual during V1 — reach out via email for
          upgrades, downgrades, or refunds.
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
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <p className="mt-6 text-xs text-stone-500">
        Need to upgrade, downgrade, or cancel? Email{' '}
        <a className="underline hover:text-stone-700" href="mailto:support@vibefollow.com">
          support@vibefollow.com
        </a>
        . Stripe self-service ships in V2.
      </p>
    </div>
  );
}
