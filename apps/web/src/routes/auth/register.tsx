import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../../lib/auth-context';
import * as authClient from '../../lib/auth-client';
import { Card } from '../../components/ui/card';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Eyebrow } from '../../components/ui/eyebrow';
import { Starburst } from '../../components/icons/starburst';

export function Register() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [email, setEmail] = useState(searchParams.get('email') ?? '');
  const [name, setName] = useState(searchParams.get('name') ?? '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await register({ email, password, name: name || undefined });
      await navigate('/projects');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setLoading(false);
    }
  }

  function handleGoogleSignup() {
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
          <span className="font-serif font-black text-lg leading-none">Vibefollow</span>
        </div>

        <Eyebrow tone="rust" prefix="arrow">
          Start a workspace
        </Eyebrow>

        <h1 className="font-serif font-black text-[44px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
          Make a new <em className="font-fraunces-display-soft italic text-orange">workspace.</em>
        </h1>

        <p className="text-charcoal-soft text-base mb-8">
          We&apos;ll have your Vibefollow workspace onboarded inside ten minutes.
        </p>

        <form
          onSubmit={(e) => {
            void handleSubmit(e);
          }}
          className="space-y-4 mb-6"
        >
          <div>
            <label htmlFor="name" className="block text-sm font-medium text-charcoal mb-1.5">
              Name <span className="text-charcoal-soft">(optional)</span>
            </label>
            <Input
              id="name"
              type="text"
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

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
              autoComplete="new-password"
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
            {loading ? 'Creating account…' : 'Create account →'}
          </Button>
        </form>

        <div className="my-6 text-center font-mono text-[11px] uppercase tracking-[0.18em] text-charcoal-soft relative">
          <span className="bg-paper px-3 relative z-10">or</span>
          <span className="absolute inset-0 top-1/2 border-t-[1.5px] border-line" />
        </div>

        <Button variant="default" type="button" onClick={handleGoogleSignup} className="w-full">
          Continue with Google
        </Button>

        <p className="mt-8 text-center text-sm text-charcoal-soft">
          Already have a workspace?{' '}
          <Link to="/auth/login" className="text-charcoal underline-offset-4 hover:underline">
            Sign in.
          </Link>
        </p>
      </Card>
    </main>
  );
}
