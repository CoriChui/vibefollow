import { lazy, Suspense, type ComponentType } from 'react';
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
import { Unsubscribe } from './routes/unsubscribe';
import { DemoPage } from './routes/demo/demo';
import { PageSpinner } from './components/ui/spinner';

function lazyEl(loader: () => Promise<{ default: ComponentType }>) {
  const C = lazy(loader);
  return (
    <Suspense
      fallback={
        <div className="min-h-[100dvh] flex items-center justify-center">
          <PageSpinner />
        </div>
      }
    >
      <C />
    </Suspense>
  );
}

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
    element: lazyEl(() => import('./routes/_protected').then((m) => ({ default: m.Protected }))),
    children: [
      {
        element: lazyEl(() =>
          import('./routes/onboarding/_wizard-shell').then((m) => ({ default: m.WizardShell })),
        ),
        children: [
          {
            path: 'project',
            element: lazyEl(() =>
              import('./routes/onboarding/step-1-project').then((m) => ({
                default: m.Step1Project,
              })),
            ),
          },
          {
            path: 'reveal',
            element: lazyEl(() =>
              import('./routes/onboarding/reveal').then((m) => ({ default: m.OnboardingReveal })),
            ),
          },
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
    element: lazyEl(() => import('./routes/_protected').then((m) => ({ default: m.Protected }))),
    children: [
      {
        index: true,
        element: lazyEl(() =>
          import('./routes/projects/index').then((m) => ({ default: m.ProjectsPicker })),
        ),
      },
      {
        element: lazyEl(() =>
          import('./components/dashboard-layout').then((m) => ({ default: m.DashboardLayout })),
        ),
        children: [
          {
            // R16 single-page workspace — composes metrics + queue + inbox.
            // This is the post-auth landing route; /queue and /replies remain
            // reachable for drill-downs via "View all" links.
            path: 'dashboard',
            element: lazyEl(() =>
              import('./routes/projects/dashboard').then((m) => ({ default: m.Dashboard })),
            ),
          },
          {
            path: 'queue',
            element: lazyEl(() =>
              import('./routes/projects/queue').then((m) => ({ default: m.Queue })),
            ),
          },
          {
            path: 'users',
            element: lazyEl(() =>
              import('./routes/projects/users').then((m) => ({ default: m.Users })),
            ),
          },
          {
            path: 'import',
            element: lazyEl(() =>
              import('./routes/projects/import').then((m) => ({ default: m.Import })),
            ),
          },
          {
            path: 'replies',
            element: lazyEl(() =>
              import('./routes/projects/replies').then((m) => ({ default: m.Replies })),
            ),
          },
          {
            path: 'replies/:id',
            element: lazyEl(() =>
              import('./routes/projects/reply-detail').then((m) => ({ default: m.ReplyDetail })),
            ),
          },
          {
            path: 'settings',
            element: lazyEl(() =>
              import('./routes/projects/settings').then((m) => ({ default: m.Settings })),
            ),
          },
          {
            path: 'billing',
            element: lazyEl(() =>
              import('./routes/projects/billing').then((m) => ({ default: m.Billing })),
            ),
          },
          {
            path: 'analytics',
            // `Analytics` is retained as a backwards-compat redirect target — the
            // dedicated /projects/analytics route was retired on 2026-05-21 (the
            // canonical surface is now the `AnalyticsChip` on the home page,
            // which opens an overlay). The route entry still maps to the same
            // component so old bookmarks or external links land on the content.
            element: lazyEl(() =>
              import('./routes/projects/analytics').then((m) => ({ default: m.Analytics })),
            ),
          },
          {
            // Phase-3 A/B strategy comparison admin page. Visible at
            // /projects/strategy-comparison; no sidebar entry yet — operators
            // navigate via the URL directly during the Phase-3 window.
            path: 'strategy-comparison',
            element: lazyEl(() =>
              import('./routes/projects/strategy-comparison').then((m) => ({
                default: m.StrategyComparison,
              })),
            ),
          },
          {
            path: 'sequences',
            element: lazyEl(() =>
              import('./routes/projects/sequences').then((m) => ({ default: m.Sequences })),
            ),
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
    element: lazyEl(() => import('./routes/_protected').then((m) => ({ default: m.Protected }))),
    children: [
      {
        element: lazyEl(() =>
          import('./components/dashboard-layout').then((m) => ({ default: m.DashboardLayout })),
        ),
        children: [
          {
            path: 'cogs',
            element: lazyEl(() => import('./routes/admin/cogs').then((m) => ({ default: m.Cogs }))),
          },
          {
            path: 'users',
            element: lazyEl(() =>
              import('./routes/admin/users').then((m) => ({ default: m.AdminUsers })),
            ),
          },
          {
            path: 'users/:id',
            element: lazyEl(() =>
              import('./routes/admin/user-detail').then((m) => ({
                default: m.AdminUserDetailPage,
              })),
            ),
          },
        ],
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
