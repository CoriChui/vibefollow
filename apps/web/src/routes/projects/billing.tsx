/**
 * Founder billing page — mid-century redesign.
 *
 * One founder-level plan header (active nurtured users pooled across projects,
 * tier limit, cancel button) plus a per-project usage breakdown table.
 *
 * Phase 2.5: subscription is founder-scoped. A single founder pays once for
 * a tier and that tier governs all their projects (with a pooled user cap
 * and a per-tier project-count cap).
 */

import { useEffect, useState } from 'react';
import {
  createCheckoutSession,
  getBillingOverview,
  getCustomerPortalUrl,
  type BillingOverview,
} from '../../lib/api';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Pill, type BadgeProps } from '@/components/ui/badge';
import { SectionHead } from '@/components/ui/section-head';
import { Skeleton } from '@/components/ui/skeleton';
import { DateTime } from 'luxon';
import { PLAN_CARDS, MONEY_BACK_GUARANTEE_DAYS, TRIAL_DAYS } from '@ai-revenue-manager/shared';

type FounderPlan = BillingOverview['founder']['plan'];

function planLabel(plan: FounderPlan): string {
  return plan === 'trial' ? 'Free trial' : plan[0].toUpperCase() + plan.slice(1);
}

function projectStatusVariant(status: string): BadgeProps['variant'] {
  if (status === 'active') return 'approved';
  if (status === 'paused_manual') return 'pending';
  return 'skipped';
}

function formatPeriodDate(iso: string | null): string | null {
  if (!iso) return null;
  return DateTime.fromISO(iso).toLocaleString({ month: 'short', day: 'numeric', year: 'numeric' });
}

function usageBarTone(percent: number | null): string {
  if (percent === null) return 'bg-teal';
  if (percent >= 100) return 'bg-rust';
  if (percent >= 80) return 'bg-orange';
  return 'bg-teal';
}

function BillingSkeleton() {
  // Skeleton-parity rule (founder feedback 2026-05-26): only mask
  // backend-loaded data. Eyebrows ("Plan", "Active nurtured users"),
  // the Breakdown section eyebrow + heading, and table column
  // headers all render as real text — only the numeric values, the
  // domain-derived plan name, the usage bar fill, and the row data
  // are skeletonised.
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading billing">
      <Card variant="paper" className="p-6 md:p-8">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8 md:gap-10 items-start">
          <div className="space-y-3">
            <Eyebrow tone="rust" prefix="none">
              Plan
            </Eyebrow>
            <Skeleton className="h-9 w-40" />
            <Skeleton className="h-4 w-44" />
          </div>
          <div className="space-y-3">
            <Eyebrow tone="teal" prefix="none">
              Active nurtured users
            </Eyebrow>
            <Skeleton className="h-9 w-32" />
            <Skeleton className="h-2 w-full rounded-pill" />
            <Skeleton className="h-[11px] w-3/4" />
          </div>
          <div className="md:justify-self-end">
            <Skeleton className="h-11 w-44 rounded-pill" />
          </div>
        </div>
      </Card>

      {/* Per-project breakdown — eyebrow + heading + column headers all real. */}
      <section className="space-y-4">
        <div>
          <Eyebrow tone="teal" prefix="none" className="mb-2">
            Breakdown
          </Eyebrow>
          <h3 className="font-serif font-bold text-[24px] leading-none tracking-[-0.02em]">
            Usage by project
          </h3>
        </div>
        <div className="border-[1.5px] border-charcoal rounded-card overflow-hidden bg-paper">
          <div className="hidden md:grid grid-cols-[2fr_1fr_1fr_auto] gap-6 px-5 py-3 bg-cream-warm border-b-[1.5px] border-charcoal font-mono text-[11px] uppercase tracking-[0.18em] text-charcoal-soft">
            <span>Project</span>
            <span className="text-right">Active nurtured</span>
            <span className="text-right">Emails sent</span>
            <span className="text-right min-w-[88px]">Status</span>
          </div>
          {Array.from({ length: 3 }).map((_, i) => (
            <div
              key={i}
              className="grid grid-cols-1 md:grid-cols-[2fr_1fr_1fr_auto] gap-2 md:gap-6 px-5 py-4 border-b-[1.5px] border-line last:border-b-0 items-center"
            >
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-4 w-20 md:ml-auto" />
              <Skeleton className="h-4 w-20 md:ml-auto" />
              <Skeleton className="h-[22px] w-16 rounded-pill md:ml-auto" />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export function Billing() {
  const [overview, setOverview] = useState<BillingOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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

  async function handleManageBilling() {
    setBusy(true);
    try {
      const { url } = await getCustomerPortalUrl();
      window.location.href = url;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to open billing portal');
      setBusy(false);
    }
  }

  const [checkoutPlan, setCheckoutPlan] = useState<string | null>(null);
  const [billingInterval, setBillingInterval] = useState<'monthly' | 'annual'>('monthly');

  async function handleUpgrade(plan: 'startup' | 'growing' | 'scale') {
    setCheckoutPlan(plan);
    setError(null);
    try {
      const { url } = await createCheckoutSession({ plan, interval: billingInterval });
      window.location.href = url;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start Checkout');
      setCheckoutPlan(null);
    }
  }

  const [pickerPulse, setPickerPulse] = useState(false);
  function scrollToPicker() {
    const el = document.getElementById('upgrade');
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setPickerPulse(true);
    setTimeout(() => setPickerPulse(false), 1200);
  }

  const founder = overview?.founder;
  const isTrial = founder?.plan === 'trial';
  const usagePercent = founder?.usagePercent ?? null;
  const periodEnd = formatPeriodDate(founder?.currentPeriodEnd ?? null);
  const isPastDue = founder?.subscriptionStatus === 'past_due';

  return (
    <div className="py-6 px-4 md:py-8 md:px-8 lg:px-12 space-y-6">
      <SectionHead
        eyebrow="Subscription"
        heading={
          <>
            <em>Billing</em> &amp; usage
          </>
        }
        sub="One subscription covers every project in your workspace, with a pooled active-nurtured-user cap."
        className="mb-2"
      />

      {error !== null && (
        <Card variant="paper" className="p-4 md:p-5 border-rust">
          <p className="text-sm text-rust" role="alert">
            {error}
          </p>
        </Card>
      )}

      {overview === null && error === null && <BillingSkeleton />}

      {overview !== null && founder && (
        <>
          {/* ── Past-due banner (highest priority surface) ───────────────── */}
          {isPastDue && (
            <Card variant="paper" className="p-5 border-rust bg-rust/5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1 min-w-0">
                  <Eyebrow tone="rust" prefix="none">
                    Payment failed
                  </Eyebrow>
                  <p className="text-sm text-charcoal">
                    Stripe couldn&rsquo;t charge your card on the last invoice. We&rsquo;ll keep
                    sending until the smart-retry window closes — update your payment method to
                    avoid losing access.
                  </p>
                </div>
                <Button
                  variant="primary"
                  size="lg"
                  onClick={() => void handleManageBilling()}
                  disabled={busy}
                >
                  Update payment method
                </Button>
              </div>
            </Card>
          )}

          {/* ── Founder header ─────────────────────────────────────────────── */}
          <Card variant="paper" className="p-6 md:p-8">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-8 md:gap-10 items-start">
              {/* Plan */}
              <div className="space-y-3">
                <Eyebrow tone="rust" prefix="none">
                  Plan
                </Eyebrow>
                <div className="flex items-center gap-3 flex-wrap">
                  <h3 className="font-serif font-bold text-[36px] leading-none tracking-[-0.02em]">
                    {planLabel(founder.plan)}
                  </h3>
                  {/* Show a status pill only when it carries signal beyond the
                      plan name itself — trial founders (rust dot = urgency)
                      or non-active subscriptions (past_due, canceled). */}
                  {isTrial && <Pill variant="pending">Trial</Pill>}
                  {!isTrial && isPastDue && <Pill variant="pending">Past due</Pill>}
                  {!isTrial && founder.subscriptionStatus === 'canceled' && (
                    <Pill variant="skipped">Canceled</Pill>
                  )}
                </div>
                {isTrial && founder.trialDaysLeft !== null && (
                  <p className="text-sm text-charcoal-soft">
                    {founder.trialDaysLeft > 0
                      ? `${founder.trialDaysLeft} day${founder.trialDaysLeft === 1 ? '' : 's'} left in trial`
                      : 'Trial has expired'}
                  </p>
                )}
                {founder.cancelAtPeriodEnd && periodEnd && (
                  <p className="text-sm text-rust">Cancels on {periodEnd}</p>
                )}
                {!isTrial && !founder.cancelAtPeriodEnd && periodEnd && (
                  <p className="text-sm text-charcoal-soft">Renews on {periodEnd}</p>
                )}
              </div>

              {/* Usage */}
              <div className="space-y-3">
                <Eyebrow tone="teal" prefix="none">
                  Active nurtured users · {DateTime.utc().toFormat('LLL yyyy')}
                </Eyebrow>
                <div className="flex items-baseline gap-2">
                  <span className="font-serif font-bold text-[36px] leading-none tracking-[-0.02em]">
                    {founder.activeNurturedUsersTotal.toLocaleString()}
                  </span>
                  {founder.activeNurturedUsersLimit !== null && (
                    <span className="font-serif text-[22px] text-charcoal-soft">
                      / {founder.activeNurturedUsersLimit.toLocaleString()}
                    </span>
                  )}
                </div>
                {founder.activeNurturedUsersLimit !== null && (
                  <div className="space-y-1.5">
                    <div className="h-2 w-full rounded-pill bg-cream-deep border-[1.5px] border-charcoal overflow-hidden">
                      <div
                        className={`h-full ${usageBarTone(usagePercent)} transition-all`}
                        style={{ width: `${Math.min(100, usagePercent ?? 0)}%` }}
                      />
                    </div>
                    <div className="flex justify-between text-[11px] font-mono uppercase tracking-[0.18em] text-charcoal-soft">
                      <span>{usagePercent ?? 0}% of plan</span>
                      {founder.projectsLimit !== null && (
                        <span>
                          {overview.projects.length} / {founder.projectsLimit} projects
                        </span>
                      )}
                    </div>
                  </div>
                )}
                {founder.activeNurturedUsersLimit === null && (
                  <p className="text-[11px] font-mono uppercase tracking-[0.18em] text-charcoal-soft">
                    Unlimited tier
                  </p>
                )}
              </div>

              {/* Actions */}
              <div className="flex md:justify-end items-start gap-3 flex-wrap">
                {isTrial && (
                  <Button variant="primary" size="lg" onClick={scrollToPicker}>
                    Upgrade plan
                  </Button>
                )}
                {!isTrial && founder.hasStripeCustomer && (
                  <Button
                    variant="primary"
                    size="lg"
                    onClick={() => void handleManageBilling()}
                    disabled={busy}
                  >
                    {busy ? 'Opening…' : 'Manage subscription'}
                  </Button>
                )}
                {!isTrial && founder.cancelAtPeriodEnd && (
                  <Pill variant="pending">Cancellation scheduled</Pill>
                )}
              </div>
            </div>
          </Card>

          {/* ── Per-project usage ──────────────────────────────────────────── */}
          {overview.projects.length > 0 && (
            <section className="space-y-4">
              <div className="flex items-end justify-between gap-4">
                <div>
                  <Eyebrow tone="teal" prefix="none" className="mb-2">
                    Breakdown
                  </Eyebrow>
                  <h3 className="font-serif font-bold text-[24px] leading-none tracking-[-0.02em]">
                    Usage by project
                  </h3>
                </div>
              </div>

              <div className="border-[1.5px] border-charcoal rounded-card overflow-hidden bg-paper">
                {/* Header row */}
                <div className="hidden md:grid grid-cols-[2fr_1fr_1fr_auto] gap-6 px-5 py-3 bg-cream-warm border-b-[1.5px] border-charcoal font-mono text-[11px] uppercase tracking-[0.18em] text-charcoal-soft">
                  <span>Project</span>
                  <span className="text-right">Active nurtured</span>
                  <span className="text-right">Emails sent</span>
                  <span className="text-right min-w-[88px]">Status</span>
                </div>
                {/* Data rows */}
                {overview.projects.map((row) => (
                  <div
                    key={row.projectId}
                    className="grid grid-cols-1 md:grid-cols-[2fr_1fr_1fr_auto] gap-2 md:gap-6 px-5 py-4 border-b-[1.5px] border-line last:border-b-0 items-center"
                  >
                    <div className="font-medium text-charcoal truncate">{row.projectName}</div>
                    <div className="md:text-right text-charcoal-soft md:text-charcoal">
                      <span className="md:hidden font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft mr-2">
                        Active
                      </span>
                      {row.activeNurturedUsers.toLocaleString()}
                    </div>
                    <div className="md:text-right text-charcoal-soft md:text-charcoal">
                      <span className="md:hidden font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft mr-2">
                        Sent
                      </span>
                      {row.emailsSent.toLocaleString()}
                    </div>
                    <div className="md:text-right md:min-w-[88px]">
                      <Pill variant={projectStatusVariant(row.status)}>{row.status}</Pill>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {overview.projects.length === 0 && (
            <Card variant="paper" className="p-12 text-center">
              <p className="text-sm text-charcoal-soft">
                No projects yet. Create one to start tracking users.
              </p>
            </Card>
          )}

          {/* ── Upgrade tier picker (trial founders only) ──────────────────── */}
          {isTrial && (
            <section
              id="upgrade"
              className={`space-y-5 scroll-mt-6 transition-all duration-300 rounded-card ${
                pickerPulse ? 'ring-4 ring-orange/40 ring-offset-2 ring-offset-cream' : ''
              }`}
            >
              <div className="flex items-end justify-between gap-4 flex-wrap">
                <div>
                  <Eyebrow tone="rust" prefix="none" className="mb-2">
                    Upgrade
                  </Eyebrow>
                  <h3 className="font-serif font-bold text-[28px] leading-none tracking-[-0.02em]">
                    Pick a tier
                  </h3>
                  <p className="text-sm text-charcoal-soft mt-2 max-w-[560px]">
                    Pay for what we nurture — not for emails sent or contacts stored. {TRIAL_DAYS}
                    -day free trial. {MONEY_BACK_GUARANTEE_DAYS}-day money-back on every paid plan.
                  </p>
                </div>
                {/* Monthly / annual toggle */}
                <div className="inline-flex border-[1.5px] border-charcoal rounded-pill bg-paper overflow-hidden">
                  {(['monthly', 'annual'] as const).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setBillingInterval(opt)}
                      className={`px-4 py-1.5 text-sm font-medium transition-colors ${
                        billingInterval === opt
                          ? 'bg-charcoal text-cream'
                          : 'text-charcoal-soft hover:text-charcoal'
                      }`}
                    >
                      {opt === 'monthly' ? 'Monthly' : 'Annual · save 25%'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-3">
                {PLAN_CARDS.map((card) => {
                  if (card.monthlyPrice === null) return null;
                  const displayPrice =
                    billingInterval === 'annual' ? card.annualPriceMonthly : card.monthlyPrice;
                  return (
                    <Card
                      key={card.plan}
                      variant="paper"
                      className={`p-5 md:p-6 flex flex-col ${
                        card.highlighted ? 'border-charcoal shadow-sm' : ''
                      }`}
                    >
                      <div className="flex items-baseline justify-between gap-2 mb-1">
                        <h4 className="font-serif font-bold text-[22px] leading-none tracking-[-0.02em]">
                          {card.name}
                        </h4>
                        {card.highlighted && (
                          <Pill variant="approved" className="text-[10px]">
                            Most popular
                          </Pill>
                        )}
                      </div>
                      <p className="text-sm text-charcoal-soft mb-4">{card.tagline}</p>

                      <div className="mb-4">
                        <div className="flex items-baseline gap-1">
                          <span className="font-serif font-bold text-[32px] leading-none tracking-[-0.02em]">
                            ${displayPrice}
                          </span>
                          <span className="text-sm text-charcoal-soft">/mo</span>
                        </div>
                        {billingInterval === 'monthly' && (
                          <p className="mt-1 text-[11px] font-mono uppercase tracking-[0.18em] text-charcoal-soft">
                            or ${card.annualPriceMonthly}/mo billed annually
                          </p>
                        )}
                      </div>

                      <ul className="mb-5 space-y-1.5 text-sm text-charcoal-soft flex-1">
                        <li className="font-medium text-charcoal">{card.limit}</li>
                        <li className="text-[12px]">{card.estimatedEmails}</li>
                        {card.features.map((feature) => (
                          <li key={feature}>{feature}</li>
                        ))}
                      </ul>

                      <Button
                        variant={card.highlighted ? 'primary' : 'outline'}
                        size="lg"
                        onClick={() =>
                          void handleUpgrade(card.plan as 'startup' | 'growing' | 'scale')
                        }
                        disabled={checkoutPlan !== null}
                        className="w-full"
                      >
                        {checkoutPlan === card.plan ? 'Loading…' : `Upgrade to ${card.name}`}
                      </Button>
                    </Card>
                  );
                })}
              </div>
            </section>
          )}

          {/* ── Refund note ────────────────────────────────────────────────── */}
          <p className="text-xs font-mono uppercase tracking-[0.18em] text-charcoal-soft pt-2">
            Need a refund? Email{' '}
            <a className="underline hover:text-charcoal" href="mailto:support@vibefollow.com">
              support@vibefollow.com
            </a>{' '}
            within {MONEY_BACK_GUARANTEE_DAYS} days of your first invoice — we&rsquo;ll process it
            the same day.
          </p>
        </>
      )}
    </div>
  );
}
