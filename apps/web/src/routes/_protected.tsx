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

  // Chat dock lives in DashboardLayout, not here — Protected wraps
  // onboarding (WizardShell) and the project picker too, neither of
  // which should surface the operational chat.
  return <Outlet />;
}
