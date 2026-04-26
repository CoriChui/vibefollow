import { createBrowserRouter, RouterProvider } from 'react-router';

const router = createBrowserRouter([
  {
    path: '/',
    element: <main>AI Revenue Manager — dashboard ships in feature 10.</main>,
  },
]);

export function App() {
  return <RouterProvider router={router} />;
}
