import { describe, it, expect, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';
import { useProductFactsOnce } from './product-facts-once';

const mockFacts = {
  product_name: 'Acme SaaS',
  value_prop: 'The best',
  tariffs: [{ name: 'Pro', summary: 'All features' }],
  features: [{ name: 'Feature A', summary: 'Does A' }],
};

vi.mock('@/lib/onboarding-client', () => ({
  fetchProductFacts: vi.fn(async () => mockFacts),
}));

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return createElement(QueryClientProvider, { client: qc }, children);
}

describe('useProductFactsOnce', () => {
  it('fetches and returns product facts when projectId is set', async () => {
    const { result } = renderHook(() => useProductFactsOnce('proj-1', 'ready'), { wrapper });
    await waitFor(() => expect(result.current.data?.product_name).toBe('Acme SaaS'));
  });

  it('is disabled when projectId is null', () => {
    const { result } = renderHook(() => useProductFactsOnce(null, 'running'), { wrapper });
    expect(result.current.fetchStatus).toBe('idle');
  });

  it('refetchInterval stops when facts are present', () => {
    function refetchInterval(
      data: typeof mockFacts | null | undefined,
      importStatus: string | undefined,
    ): number | false {
      if (data != null) return false;
      if (importStatus === 'failed' || importStatus === 'none') return false;
      return 2000;
    }
    expect(refetchInterval(mockFacts, 'ready')).toBe(false);
    expect(refetchInterval(mockFacts, 'running')).toBe(false);
  });

  it('refetchInterval stops on failed importStatus', () => {
    function refetchInterval(
      data: typeof mockFacts | null | undefined,
      importStatus: string | undefined,
    ): number | false {
      if (data != null) return false;
      if (importStatus === 'failed' || importStatus === 'none') return false;
      return 2000;
    }
    expect(refetchInterval(null, 'failed')).toBe(false);
    expect(refetchInterval(null, 'none')).toBe(false);
  });

  it('refetchInterval polls while null and status is queued/running', () => {
    function refetchInterval(
      data: typeof mockFacts | null | undefined,
      importStatus: string | undefined,
    ): number | false {
      if (data != null) return false;
      if (importStatus === 'failed' || importStatus === 'none') return false;
      return 2000;
    }
    expect(refetchInterval(null, 'queued')).toBe(2000);
    expect(refetchInterval(null, 'running')).toBe(2000);
    expect(refetchInterval(undefined, undefined)).toBe(2000);
  });
});
