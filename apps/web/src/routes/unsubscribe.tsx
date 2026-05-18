import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { submitUnsubscribe } from '../lib/unsubscribe-client';
import { Card } from '../components/ui/card';
import { Button } from '../components/ui/button';
import { Eyebrow } from '../components/ui/eyebrow';
import { Starburst } from '../components/icons/starburst';

type SubmitState =
  | { status: 'submitting' }
  | { status: 'success'; email: string }
  | { status: 'error'; message: string };

export function Unsubscribe() {
  const { token } = useParams<{ token: string }>();
  const [state, setState] = useState<SubmitState>({ status: 'submitting' });

  function doSubmit() {
    setState({ status: 'submitting' });
    if (!token) {
      setState({ status: 'error', message: 'Invalid unsubscribe link — token is missing.' });
      return;
    }
    submitUnsubscribe(token)
      .then((result) => {
        setState({ status: 'success', email: result.email });
      })
      .catch((err: unknown) => {
        const message =
          err instanceof Error ? err.message : 'An unexpected error occurred. Please try again.';
        setState({ status: 'error', message });
      });
  }

  useEffect(() => {
    doSubmit();
  }, [token]); // doSubmit is defined in render scope; token is the only meaningful dep

  return (
    <main className="min-h-[100dvh] flex items-center justify-center px-8 py-16">
      <Card
        variant="cream"
        className="w-full max-w-[480px] p-10 lg:p-12 relative overflow-hidden text-center"
      >
        {/* Ornament */}
        <Starburst
          size={72}
          color="#C8A84B"
          centerColor="#C8A84B"
          className="absolute -top-3 -right-3 opacity-[0.18] pointer-events-none"
        />

        <Eyebrow tone="rust" prefix="rule" className="justify-center">
          Unsubscribed
        </Eyebrow>

        {state.status === 'submitting' && (
          <>
            <h1 className="font-serif font-black text-[44px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
              One <em className="font-fraunces-display-soft italic text-orange">moment.</em>
            </h1>
            <p className="text-charcoal-soft text-base" role="status">
              Processing your unsubscribe…
            </p>
          </>
        )}

        {state.status === 'success' && (
          <>
            <h1 className="font-serif font-black text-[44px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
              You&apos;re{' '}
              <em className="font-fraunces-display-soft italic text-orange">off the list.</em>
            </h1>
            <p className="text-charcoal-soft text-base">
              <span className="font-medium text-charcoal">{state.email}</span> will no longer
              receive emails from this product. No further messages will be sent.
            </p>
          </>
        )}

        {state.status === 'error' && (
          <>
            <h1 className="font-serif font-black text-[44px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
              Something went{' '}
              <em className="font-fraunces-display-soft italic text-orange">wrong.</em>
            </h1>
            <p className="text-rust text-base mb-6" role="alert">
              {state.message}
            </p>
            <Button variant="default" type="button" onClick={doSubmit} className="w-full">
              Try again
            </Button>
          </>
        )}
      </Card>
    </main>
  );
}
