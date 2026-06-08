import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';

vi.mock('@/lib/stripe-connection-client', () => ({
  getStripeConnection: vi.fn(),
  connectStripe: vi.fn(),
  disconnectStripe: vi.fn(),
  startStripeBackfill: vi.fn(),
}));

const stripeClient = await import('@/lib/stripe-connection-client');
const { useStripeConnection, useConnectStripe, useDisconnectStripe, useStripeBackfill } =
  await import('./stripe-connection');

function makeWrapper(client: QueryClient) {
  return ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
}

function makeClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

describe('useStripeConnection', () => {
  beforeEach(() => vi.clearAllMocks());

  it('fetches and returns the connection status when projectId is set', async () => {
    (stripeClient.getStripeConnection as ReturnType<typeof vi.fn>).mockResolvedValue({
      connected: true,
      stripeAccountId: 'acct_123',
      lastBackfillAt: null,
      status: 'active',
    });

    const client = makeClient();
    const { result } = renderHook(() => useStripeConnection('proj-1'), {
      wrapper: makeWrapper(client),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({
      connected: true,
      stripeAccountId: 'acct_123',
      lastBackfillAt: null,
      status: 'active',
    });
  });

  it('is disabled (idle) when projectId is null', () => {
    const client = makeClient();
    const { result } = renderHook(() => useStripeConnection(null), {
      wrapper: makeWrapper(client),
    });

    expect(result.current.fetchStatus).toBe('idle');
    expect(stripeClient.getStripeConnection).not.toHaveBeenCalled();
  });

  it('returns not-connected shape when Stripe is not set up', async () => {
    (stripeClient.getStripeConnection as ReturnType<typeof vi.fn>).mockResolvedValue({
      connected: false,
    });

    const client = makeClient();
    const { result } = renderHook(() => useStripeConnection('proj-1'), {
      wrapper: makeWrapper(client),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({ connected: false });
  });
});

describe('useConnectStripe', () => {
  beforeEach(() => vi.clearAllMocks());

  it('calls connectStripe and invalidates the query cache on success', async () => {
    (stripeClient.connectStripe as ReturnType<typeof vi.fn>).mockResolvedValue({
      stripeAccountId: 'acct_123',
      status: 'active',
    });

    const client = makeClient();
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useConnectStripe('proj-1'), {
      wrapper: makeWrapper(client),
    });

    await act(async () => {
      await result.current.mutateAsync('rk_live_abc');
    });

    expect(stripeClient.connectStripe).toHaveBeenCalledWith('proj-1', 'rk_live_abc');
    expect(invalidateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ['stripe-connection', 'proj-1'] }),
    );
  });
});

describe('useDisconnectStripe', () => {
  beforeEach(() => vi.clearAllMocks());

  it('calls disconnectStripe and invalidates the query cache on success', async () => {
    (stripeClient.disconnectStripe as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);

    const client = makeClient();
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useDisconnectStripe('proj-1'), {
      wrapper: makeWrapper(client),
    });

    await act(async () => {
      await result.current.mutateAsync();
    });

    expect(stripeClient.disconnectStripe).toHaveBeenCalledWith('proj-1');
    expect(invalidateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ['stripe-connection', 'proj-1'] }),
    );
  });
});

describe('useStripeBackfill', () => {
  beforeEach(() => vi.clearAllMocks());

  it('calls startStripeBackfill with no months (all time) by default', async () => {
    (stripeClient.startStripeBackfill as ReturnType<typeof vi.fn>).mockResolvedValue({
      jobId: 'job-xyz',
      status: 'queued',
    });

    const client = makeClient();
    const { result } = renderHook(() => useStripeBackfill('proj-1'), {
      wrapper: makeWrapper(client),
    });

    let returnValue: { jobId: string; status: string } | undefined;
    await act(async () => {
      returnValue = await result.current.mutateAsync(undefined);
    });

    expect(stripeClient.startStripeBackfill).toHaveBeenCalledWith('proj-1', undefined);
    expect(returnValue).toEqual({ jobId: 'job-xyz', status: 'queued' });
  });

  it('passes backfillMonths when specified', async () => {
    (stripeClient.startStripeBackfill as ReturnType<typeof vi.fn>).mockResolvedValue({
      jobId: 'job-xyz',
      status: 'queued',
    });

    const client = makeClient();
    const { result } = renderHook(() => useStripeBackfill('proj-1'), {
      wrapper: makeWrapper(client),
    });

    await act(async () => {
      await result.current.mutateAsync(6);
    });

    expect(stripeClient.startStripeBackfill).toHaveBeenCalledWith('proj-1', 6);
  });
});
