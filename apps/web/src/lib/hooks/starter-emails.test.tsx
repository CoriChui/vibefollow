import { describe, it, expect, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';
import { useStarterEmails } from './starter-emails';

vi.mock('@/lib/starter-emails-client', () => ({
  getStarterEmails: vi.fn(async () => [
    {
      id: '1',
      moment: 'welcome',
      status: 'ready',
      subjectSamples: ['Hi'],
      html: '<p>x</p>',
      text: 'x',
      isFallback: false,
    },
  ]),
}));

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return createElement(QueryClientProvider, { client: qc }, children);
}

describe('useStarterEmails', () => {
  it('fetches and returns rows when projectId is set', async () => {
    const { result } = renderHook(() => useStarterEmails('proj-1'), { wrapper });
    await waitFor(() => expect(result.current.data?.length).toBe(1));
    expect(result.current.data?.[0].status).toBe('ready');
  });
  it('is disabled when projectId is null', () => {
    const { result } = renderHook(() => useStarterEmails(null), { wrapper });
    expect(result.current.fetchStatus).toBe('idle');
  });
});
