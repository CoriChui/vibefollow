import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { submitUnsubscribe } from '../lib/unsubscribe-client';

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
    <div className="min-h-screen flex items-center justify-center bg-gray-50">
      <div className="w-full max-w-md space-y-6 p-8 bg-white rounded-lg shadow text-center">
        <h1 className="text-2xl font-semibold text-gray-900">Unsubscribe</h1>

        {state.status === 'submitting' && (
          <p className="text-gray-500" role="status">
            Processing your unsubscribe…
          </p>
        )}

        {state.status === 'success' && (
          <div>
            <p className="text-green-700 font-medium">You have been unsubscribed.</p>
            <p className="mt-2 text-sm text-gray-500">
              <span className="font-medium">{state.email}</span> will no longer receive emails from
              this product.
            </p>
          </div>
        )}

        {state.status === 'error' && (
          <div className="space-y-4">
            <p className="text-red-600" role="alert">
              {state.message}
            </p>
            <button
              type="button"
              onClick={doSubmit}
              className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2"
            >
              Try again
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
