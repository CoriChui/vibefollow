import { Navigate, Outlet } from 'react-router';
import { useAuth } from '../lib/auth-context';
import { PageSpinner } from '../components/ui/spinner';

export function Protected() {
  const { status } = useAuth();

  if (status === 'loading') {
    return <PageSpinner />;
  }

  if (status === 'guest') {
    return <Navigate to="/auth/login" replace />;
  }

  return <Outlet />;
}
