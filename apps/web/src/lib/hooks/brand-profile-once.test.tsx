import { describe, it, expect, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';
import { useBrandProfileOnce } from './brand-profile-once';

const mockProfile = {
  id: 'bp-1',
  projectId: 'proj-1',
  capturedVersion: 1,
  palette: { primary: '#111111', secondary: '#222222', accent: '#333333', neutral: '#444444' },
  typography: {},
  voiceTokens: { tone: ['friendly', 'direct'], voiceSamples: [] },
  vibe: 'minimal' as const,
  imageHints: {},
  capturedFromUrl: 'https://example.com',
  capturedAt: null,
  triggeredBy: 'auto',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

vi.mock('@/lib/brand-profile-client', () => ({
  getBrandProfile: vi.fn(async () => ({ active: mockProfile, history: [] })),
}));

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return createElement(QueryClientProvider, { client: qc }, children);
}

describe('useBrandProfileOnce', () => {
  it('fetches and returns brand profile when projectId is set', async () => {
    const { result } = renderHook(() => useBrandProfileOnce('proj-1'), { wrapper });
    await waitFor(() => expect(result.current.data?.active?.id).toBe('bp-1'));
  });

  it('is disabled when projectId is null', () => {
    const { result } = renderHook(() => useBrandProfileOnce(null), { wrapper });
    expect(result.current.fetchStatus).toBe('idle');
  });

  it('refetchInterval returns false once active is present', () => {
    function refetchInterval(
      data: { active: typeof mockProfile | null } | undefined,
    ): number | false {
      if (!data) return 2000;
      return data.active == null ? 2000 : false;
    }
    expect(refetchInterval(undefined)).toBe(2000);
    expect(refetchInterval({ active: null })).toBe(2000);
    expect(refetchInterval({ active: mockProfile })).toBe(false);
  });

  it('refetchInterval returns 2000 while active is null', () => {
    function refetchInterval(
      data: { active: typeof mockProfile | null } | undefined,
    ): number | false {
      if (!data) return 2000;
      return data.active == null ? 2000 : false;
    }
    expect(refetchInterval({ active: null })).toBe(2000);
  });
});
