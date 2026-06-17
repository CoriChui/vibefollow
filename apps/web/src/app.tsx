import { createBrowserRouter, Navigate, RouterProvider } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { queryClient } from './lib/query-client';
import { AuthProvider, useAuth } from './lib/auth-context';
import { ChatContextProvider } from './lib/chat-context';
import { ChatLauncherProvider, useChatLauncher } from './lib/chat-launcher';
import { useCmdK } from './hooks/useCmdK';
import { Login } from './routes/auth/login';
import { Register } from './routes/auth/register';
import { GoogleCallback } from './routes/auth/google-callback';
import { Protected } from './routes/_protected';
import { DashboardLayout } from './components/dashboard-layout';
import { ProjectsPicker } from './routes/projects/index';
import { Dashboard } from './routes/projects/dashboard';
import { Queue } from './routes/projects/queue';
import { Replies } from './routes/projects/replies';
import { ReplyDetail } from './routes/projects/reply-detail';
import { Users } from './routes/projects/users';
import { Import } from './routes/projects/import';
import { Settings } from './routes/projects/settings';
import { Analytics } from './routes/projects/analytics';
// `Analytics` is retained as a backwards-compat redirect target — the
// dedicated /projects/analytics route was retired on 2026-05-21 (the
// canonical surface is now the `AnalyticsChip` on the home page,
// which opens an overlay). The route entry still maps to the same
// component so old bookmarks or external links land on the content.
import { StrategyComparison } from './routes/projects/strategy-comparison';
import { Sequences } from './routes/projects/sequences';
import { Billing } from './routes/projects/billing';
import { Unsubscribe } from './routes/unsubscribe';
import { DemoPage } from './routes/demo/demo';
import { WizardShell } from './routes/onboarding/_wizard-shell';
import { Step1Project } from './routes/onboarding/step-1-project';
import { OnboardingReveal } from './routes/onboarding/reveal';
import { Cogs } from './routes/admin/cogs';

function HomeRedirect() {
  const { status } = useAuth();
  if (status === 'authed') return <Navigate to="/projects" replace />;
  if (status === 'guest') return <Navigate to="/auth/login" replace />;
  // 'loading' — render nothing so the auth check doesn't flash a placeholder
  // before resolving. The auth context's initial fetch completes in <100ms in
  // practice; longer waits mean the API is unreachable and the user has bigger
  // problems than a blank screen.
  return null;
}

const router = createBrowserRouter([
  {
    path: '/',
    element: <HomeRedirect />,
  },
  {
    path: '/auth/login',
    element: <Login />,
  },
  {
    path: '/auth/register',
    element: <Register />,
  },
  {
    path: '/auth/google/callback',
    element: <GoogleCallback />,
  },
  {
    path: '/unsubscribe/:token',
    element: <Unsubscribe />,
  },
  {
    // Public lead-magnet demo — no auth shell, no Protected wrapper.
    // Mirrors /unsubscribe/:token in mounting pattern.
    path: '/demo',
    element: <DemoPage />,
  },
  {
    // Onboarding wizard — requires auth but has its own layout (not DashboardLayout)
    path: '/onboarding',
    element: <Protected />,
    children: [
      {
        element: <WizardShell />,
        children: [
          { path: 'project', element: <Step1Project /> },
          { path: 'reveal', element: <OnboardingReveal /> },
          { path: 'kb', element: <Navigate to="/projects/dashboard" replace /> },
          { path: 'email-domain', element: <Navigate to="/projects/dashboard" replace /> },
          { path: 'connect', element: <Navigate to="/projects/dashboard" replace /> },
          { path: 'review', element: <Navigate to="/projects/dashboard" replace /> },
          { path: 'import', element: <Navigate to="/projects/dashboard" replace /> },
        ],
      },
    ],
  },
  {
    path: '/projects',
    element: <Protected />,
    children: [
      {
        index: true,
        element: <ProjectsPicker />,
      },
      {
        element: <DashboardLayout />,
        children: [
          {
            // R16 single-page workspace — composes metrics + queue + inbox.
            // This is the post-auth landing route; /queue and /replies remain
            // reachable for drill-downs via "View all" links.
            path: 'dashboard',
            element: <Dashboard />,
          },
          {
            path: 'queue',
            element: <Queue />,
          },
          {
            path: 'users',
            element: <Users />,
          },
          {
            path: 'import',
            element: <Import />,
          },
          {
            path: 'replies',
            element: <Replies />,
          },
          {
            path: 'replies/:id',
            element: <ReplyDetail />,
          },
          {
            path: 'settings',
            element: <Settings />,
          },
          {
            path: 'billing',
            element: <Billing />,
          },
          {
            path: 'analytics',
            element: <Analytics />,
          },
          {
            // Phase-3 A/B strategy comparison admin page. Visible at
            // /projects/strategy-comparison; no sidebar entry yet — operators
            // navigate via the URL directly during the Phase-3 window.
            path: 'strategy-comparison',
            element: <StrategyComparison />,
          },
          {
            path: 'sequences',
            element: <Sequences />,
          },
        ],
      },
    ],
  },
  {
    // Admin surfaces. Server-side AdminGuard does the real gating against
    // ADMIN_EMAILS; the route is just behind Protected so guests bounce
    // to login first.
    path: '/admin',
    element: <Protected />,
    children: [
      {
        element: <DashboardLayout />,
        children: [{ path: 'cogs', element: <Cogs /> }],
      },
    ],
  },
]);

function ChatShell({ children }: { children: React.ReactNode }) {
  const { toggle } = useChatLauncher();
  useCmdK(toggle);
  return <>{children}</>;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ChatContextProvider>
          <ChatLauncherProvider>
            <ChatShell>
              <RouterProvider router={router} />
            </ChatShell>
          </ChatLauncherProvider>
        </ChatContextProvider>
      </AuthProvider>
      {import.meta.env.DEV && (
        <ReactQueryDevtools initialIsOpen={false} buttonPosition="bottom-left" />
      )}
    </QueryClientProvider>
  );
}
