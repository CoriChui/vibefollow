import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../../lib/auth-context';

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

  return <div>Loading…</div>;
}
