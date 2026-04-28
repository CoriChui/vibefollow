import { createBrowserRouter, Navigate, RouterProvider } from 'react-router';
import { AuthProvider, useAuth } from './lib/auth-context';
import { Login } from './routes/auth/login';
import { Register } from './routes/auth/register';
import { GoogleCallback } from './routes/auth/google-callback';
import { Protected } from './routes/_protected';
import { DashboardLayout } from './components/dashboard-layout';
import { ProjectsPicker } from './routes/projects/index';
import { Queue } from './routes/projects/queue';
import { Replies } from './routes/projects/replies';
import { ReplyDetail } from './routes/projects/reply-detail';
import { Users } from './routes/projects/users';
import { Settings } from './routes/projects/settings';
import { Analytics } from './routes/projects/analytics';
import { Unsubscribe } from './routes/unsubscribe';

function HomeRedirect() {
  const { status } = useAuth();
  // Redirect authenticated founders straight to the project picker.
  if (status === 'authed') return <Navigate to="/projects" replace />;
  // While loading or as guest, render the landing — always includes "AI Revenue Manager"
  // so main.test.tsx assertion passes regardless of auth state.
  return (
    <main className="min-h-screen flex flex-col items-center justify-center bg-gray-50 text-center px-4">
      <h1 className="text-3xl font-semibold text-gray-900">AI Revenue Manager</h1>
      <p className="mt-3 text-gray-500 max-w-md">
        Autonomous lifecycle emails for your SaaS — grounded in your product knowledge.
      </p>
      {status === 'loading' ? (
        <p className="mt-6 text-sm text-gray-400">Loading…</p>
      ) : (
        <a
          href="/auth/login"
          className="mt-6 inline-block rounded-md bg-blue-600 px-6 py-2 text-sm font-medium text-white hover:bg-blue-700"
        >
          Get started
        </a>
      )}
    </main>
  );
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
            path: 'queue',
            element: <Queue />,
          },
          {
            path: 'users',
            element: <Users />,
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
            path: 'analytics',
            element: <Analytics />,
          },
        ],
      },
    ],
  },
]);

export function App() {
  return (
    <AuthProvider>
      <RouterProvider router={router} />
    </AuthProvider>
  );
}
