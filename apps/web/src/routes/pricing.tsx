/**
 * Public pricing page. Static, SEO-friendly, no auth.
 *
 * All tier metadata is sourced from `@ai-revenue-manager/shared` (PLAN_CARDS)
 * so any tier change is a single-file edit. The CTA links to /auth/register
 * which kicks off the 14-day no-CC trial.
 */

import { useState } from 'react';
import { Link } from 'react-router';
import { PLAN_CARDS, TRIAL_DAYS, MONEY_BACK_GUARANTEE_DAYS } from '@ai-revenue-manager/shared';
import { useAuth } from '../lib/auth-context';
import { createCheckoutSession, getBillingOverview } from '../lib/api';

const FAQ = [
  {
    q: 'What happens if I have a slow month?',
    a: "Nothing. We'll suggest a downgrade if you're consistently below your tier for 2 months — but no auto-downgrade, no penalty, no fuss.",
  },
  {
    q: 'What if I exceed my plan?',
    a: "We keep nurturing up to 10% over your tier. After that, we pause new trials and email you to upgrade. You're never blindsided.",
  },
  {
    q: 'What counts as an "active nurtured user"?',
    a: "A user we actively send nurture emails to in a given month. Once they pay (or you mark them as cancelled/churned), they're no longer counted.",
  },
  {
    q: 'Why not bill per conversion?',
    a: 'Because attribution is messy. Did our email convert them, or was it your retargeting campaign? Billing by what we actually do (nurture trials) is fairer to both sides.',
  },
  {
    q: 'Can I cancel anytime?',
    a: 'Yes. Monthly plans cancel at end of cycle. Annual plans run for 12 months but you can stop using anytime.',
  },
  {
    q: `What if it doesn't work for me?`,
    a: `Full refund within ${MONEY_BACK_GUARANTEE_DAYS} days of your first paid invoice. No questions, no forms — email us and we'll process it.`,
  },
];

function formatPrice(n: number | null): string {
  return n === null ? 'Custom' : `$${n}`;
}

export function Pricing() {
  const { status } = useAuth();
  const [checkoutBusy, setCheckoutBusy] = useState<string | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  async function startCheckout(plan: 'startup' | 'growing' | 'scale') {
    setCheckoutError(null);
    setCheckoutBusy(plan);
    try {
      // The Checkout endpoint requires a projectId. Resolve the founder's
      // first project here; in the multi-project case we'd surface a picker.
      const overview = await getBillingOverview();
      if (overview.length === 0) {
        window.location.href = '/onboarding/project';
        return;
      }
      const projectId = overview[0].projectId;
      const { url } = await createCheckoutSession({ projectId, plan, interval: 'monthly' });
      window.location.href = url;
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'Could not start Checkout');
    } finally {
      setCheckoutBusy(null);
    }
  }

  return (
    <div className="min-h-screen bg-stone-50">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-6 lg:px-8">
          <Link to="/" className="text-lg font-semibold text-stone-900">
            Vibefollow
          </Link>
          <Link
            to="/auth/login"
            className="text-sm font-medium text-stone-700 hover:text-stone-900"
          >
            Sign in
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="mb-12 text-center">
          <h1 className="text-4xl font-semibold tracking-tight text-stone-900 sm:text-5xl">
            Pay for what you nurture. Not for what you guess.
          </h1>
          <p className="mx-auto mt-4 max-w-2xl text-base text-stone-600">
            Other tools bill you by emails sent or contacts stored. We bill you by how many trial
            users we actively nurture for you. No flow charts to build. No sequences to write. Just
            plug in and let it run.
          </p>
        </div>

        <section className="grid gap-6 md:grid-cols-3">
          {PLAN_CARDS.map((card) => (
            <article
              key={card.plan}
              className={
                'rounded-lg border bg-white p-6 ' +
                (card.highlighted
                  ? 'border-stone-900 shadow-md ring-1 ring-stone-900/10'
                  : 'border-stone-200')
              }
            >
              <header className="mb-4">
                <h2 className="text-xl font-semibold text-stone-900">{card.name}</h2>
                <p className="mt-1 text-sm text-stone-600">{card.tagline}</p>
              </header>

              <div className="mb-4">
                <div className="flex items-baseline gap-1">
                  <span className="text-3xl font-semibold text-stone-900">
                    {formatPrice(card.monthlyPrice)}
                  </span>
                  {card.monthlyPrice !== null && (
                    <span className="text-sm text-stone-500">/mo</span>
                  )}
                </div>
                {card.annualPriceMonthly !== null && (
                  <p className="mt-1 text-xs text-stone-500">
                    or ${card.annualPriceMonthly}/mo billed annually
                  </p>
                )}
              </div>

              <ul className="mb-6 space-y-2 text-sm text-stone-700">
                <li className="font-medium text-stone-900">{card.limit}</li>
                <li className="text-stone-500">{card.estimatedEmails}</li>
                {card.features.map((feature) => (
                  <li key={feature}>{feature}</li>
                ))}
              </ul>

              <p className="mb-4 text-xs text-stone-500">Best for: {card.bestFor}</p>

              {status === 'authed' ? (
                <button
                  onClick={() => {
                    void startCheckout(card.plan as 'startup' | 'growing' | 'scale');
                  }}
                  disabled={checkoutBusy !== null}
                  className={
                    'block w-full rounded-md px-4 py-2 text-center text-sm font-medium transition disabled:opacity-50 ' +
                    (card.highlighted
                      ? 'bg-stone-900 text-white hover:bg-stone-800'
                      : 'border border-stone-300 text-stone-900 hover:bg-stone-100')
                  }
                >
                  {checkoutBusy === card.plan ? 'Loading…' : `Upgrade to ${card.name}`}
                </button>
              ) : (
                <Link
                  to="/auth/register"
                  className={
                    'block w-full rounded-md px-4 py-2 text-center text-sm font-medium transition ' +
                    (card.highlighted
                      ? 'bg-stone-900 text-white hover:bg-stone-800'
                      : 'border border-stone-300 text-stone-900 hover:bg-stone-100')
                  }
                >
                  Start {TRIAL_DAYS}-day free trial
                </Link>
              )}
            </article>
          ))}
        </section>

        {checkoutError !== null && (
          <p className="mt-6 rounded border border-red-200 bg-red-50 px-4 py-3 text-center text-sm text-red-800">
            {checkoutError}
          </p>
        )}

        <p className="mt-6 text-center text-xs text-stone-500">
          {TRIAL_DAYS}-day free trial · No credit card required · {MONEY_BACK_GUARANTEE_DAYS}-day
          money-back guarantee on every paid plan
        </p>

        <section className="mt-16">
          <h2 className="mb-6 text-center text-2xl font-semibold text-stone-900">
            Frequently asked
          </h2>
          <dl className="mx-auto max-w-3xl space-y-6">
            {FAQ.map((item) => (
              <div key={item.q}>
                <dt className="text-sm font-semibold text-stone-900">{item.q}</dt>
                <dd className="mt-1 text-sm text-stone-600">{item.a}</dd>
              </div>
            ))}
          </dl>
        </section>
      </main>

      <footer className="mt-16 border-t border-stone-200 bg-white py-6 text-center text-xs text-stone-500">
        © {new Date().getFullYear()} Vibefollow
      </footer>
    </div>
  );
}
