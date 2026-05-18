import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../../lib/auth-context';
import * as authClient from '../../lib/auth-client';
import { Card } from '../../components/ui/card';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Eyebrow } from '../../components/ui/eyebrow';
import { Starburst } from '../../components/icons/starburst';

export function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Surface OAuth-callback errors as a soft notice (no native browser alert).
  // The api redirects here on cancelled-consent / denied scope / conflict
  // / generic link failure rather than rendering a raw 401 JSON blob at
  // the API origin.
  useEffect(() => {
    const e = searchParams.get('error');
    if (e === 'oauth_conflict') {
      setError(
        'That Google account is already linked to a different sign-in. ' +
          'Use the original account or sign in with your password and unlink first.',
      );
    } else if (e === 'oauth' || e === 'google') {
      setError('Google sign-in was cancelled. You can try again or use your password.');
    }
    if (e) {
      // Drop the param so a reload doesn't re-show the message.
      const next = new URLSearchParams(searchParams);
      next.delete('error');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await login({ email, password });
      await navigate('/projects');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  function handleGoogleLogin() {
    authClient.loginWithGoogle();
  }

  return (
    <main className="min-h-[100dvh] flex items-center justify-center px-8 py-16">
      <Card variant="cream" className="w-full max-w-[480px] p-10 lg:p-12 relative overflow-hidden">
        {/* Ornament */}
        <Starburst
          size={80}
          color="#E8743C"
          centerColor="#E8743C"
          className="absolute -top-4 -right-4 opacity-[0.13] pointer-events-none"
        />

        <div className="flex items-center gap-3 mb-6">
          <span className="font-serif font-black text-lg leading-none">AI Revenue Manager</span>
        </div>

        <Eyebrow tone="rust" prefix="arrow">
          Sign in
        </Eyebrow>

        <h1 className="font-serif font-black text-[44px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
          Welcome <em className="font-fraunces-display-soft italic text-orange">back.</em>
        </h1>

        <p className="text-charcoal-soft text-base mb-8">Pick up where you left off.</p>

        <form
          onSubmit={(e) => {
            void handleSubmit(e);
          }}
          className="space-y-4 mb-6"
        >
          <div>
            <label htmlFor="email" className="block text-sm font-medium text-charcoal mb-1.5">
              Email
            </label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="password" className="block text-sm font-medium text-charcoal mb-1.5">
              Password
            </label>
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>

          {error && (
            <p className="text-sm text-rust" role="alert">
              {error}
            </p>
          )}

          <Button variant="orange" type="submit" disabled={loading} className="w-full">
            {loading ? 'Signing in…' : 'Sign in →'}
          </Button>
        </form>

        <div className="my-6 text-center font-mono text-[11px] uppercase tracking-[0.18em] text-charcoal-soft relative">
          <span className="bg-paper px-3 relative z-10">or</span>
          <span className="absolute inset-0 top-1/2 border-t-[1.5px] border-line" />
        </div>

        <Button variant="default" type="button" onClick={handleGoogleLogin} className="w-full">
          Continue with Google
        </Button>

        <p className="mt-8 text-center text-sm text-charcoal-soft">
          No account?{' '}
          <Link to="/auth/register" className="text-charcoal underline-offset-4 hover:underline">
            Create one
          </Link>
        </p>
      </Card>
    </main>
  );
}
