// Test render helper for components that use TanStack Query.
//
// Every test that mounts a component calling `useQuery` / `useMutation` MUST
// render via this helper (not raw `@testing-library/react#render`), otherwise
// the hook throws "No QueryClient set". We deliberately mint a FRESH client
// per call so cache state never leaks between cases — react-query's cache is
// process-wide; one cached value carried into the next test is a flaky-test
// generator.
//
// We also wire MemoryRouter so component code calling `useNavigate()` /
// `<Link>` doesn't blow up — matching the ad-hoc `MemoryRouter` blocks each
// test was building by hand.

import type { ReactElement, ReactNode } from 'react';
import { render, type RenderOptions, type RenderResult } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * Mint a fresh QueryClient for a single test. Defaults are stripped down so
 * retries don't slow tests and refetches don't fire on focus/reconnect.
 */
export function createTestQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
        // staleTime infinity prevents reactive refetches inside a single test;
        // refetches that the test wants must be explicit (invalidate, refetch).
        staleTime: Infinity,
        gcTime: Infinity,
      },
      mutations: { retry: false },
    },
  });
}

export interface RenderWithProvidersOptions extends RenderOptions {
  /** Override the QueryClient (rare — usually let the helper mint a fresh one). */
  queryClient?: QueryClient;
  /** Initial entries for MemoryRouter. Defaults to `['/']`. */
  routerEntries?: string[];
}

export interface RenderWithProvidersResult extends RenderResult {
  queryClient: QueryClient;
}

export function renderWithProviders(
  ui: ReactElement,
  { queryClient, routerEntries = ['/'], ...rest }: RenderWithProvidersOptions = {},
): RenderWithProvidersResult {
  const client = queryClient ?? createTestQueryClient();

  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={routerEntries}>{children}</MemoryRouter>
      </QueryClientProvider>
    );
  }

  const result = render(ui, { wrapper: Wrapper, ...rest });
  return { ...result, queryClient: client };
}
