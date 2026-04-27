import { Navigate, Outlet } from 'react-router';
import { useAuth } from '../lib/auth-context';

export function Protected() {
  const { status } = useAuth();

  if (status === 'loading') {
    return <div>Loading…</div>;
  }

  if (status === 'guest') {
    return <Navigate to="/auth/login" replace />;
  }

  return <Outlet />;
}
