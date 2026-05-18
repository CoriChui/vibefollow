import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../../lib/auth-context';
import { Card } from '../../components/ui/card';
import { StarburstLoader } from '../../components/icons/starburst-loader';

export function GoogleCallback() {
  const { status, refresh } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (status === 'authed') {
      void navigate('/projects');
    } else if (status === 'guest') {
      void navigate('/auth/login?error=google');
    }
    // status === 'loading' — wait
  }, [status, navigate]);

  return (
    <main className="min-h-[100dvh] flex items-center justify-center px-8 py-16">
      <Card
        variant="cream"
        className="w-full max-w-[480px] p-10 lg:p-12 flex flex-col items-center text-center gap-6 relative overflow-hidden"
      >
        <StarburstLoader size={64} />

        <h1 className="font-serif font-black text-[36px] leading-none tracking-tight font-fraunces-display">
          Hooking you up.{' '}
          <em className="font-fraunces-display-soft italic text-orange">One moment.</em>
        </h1>

        <p className="text-charcoal-soft text-base" role="status">
          Loading…
        </p>
      </Card>
    </main>
  );
}
