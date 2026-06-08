// Stripe connection query + backfill mutation hooks.
// Mirrors the pattern in settings.ts: thin TanStack Query wrappers
// around the stripe-connection-client functions.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  connectStripe,
  disconnectStripe,
  getStripeConnection,
  startStripeBackfill,
  type StripeBackfillResponse,
  type StripeConnectResponse,
  type StripeConnectionResult,
} from '@/lib/stripe-connection-client';
import { qk } from '@/lib/query-keys';

export type { StripeConnectionResult, StripeConnectResponse, StripeBackfillResponse };

// ── Query ─────────────────────────────────────────────────────────────────────

export function useStripeConnection(projectId: string | null) {
  return useQuery({
    queryKey: qk.stripeConnection(projectId ?? '__no_project__'),
    queryFn: (): Promise<StripeConnectionResult> => {
      if (projectId === null) throw new Error('useStripeConnection called without projectId');
      return getStripeConnection(projectId);
    },
    enabled: projectId !== null,
  });
}

// ── Connect mutation ──────────────────────────────────────────────────────────

export function useConnectStripe(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (restrictedKey: string) => connectStripe(projectId, restrictedKey),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.stripeConnection(projectId) });
    },
  });
}

// ── Disconnect mutation ───────────────────────────────────────────────────────

export function useDisconnectStripe(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => disconnectStripe(projectId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.stripeConnection(projectId) });
    },
  });
}

// ── Backfill mutation ─────────────────────────────────────────────────────────

export function useStripeBackfill(projectId: string) {
  return useMutation({
    mutationFn: (backfillMonths?: number | null) => startStripeBackfill(projectId, backfillMonths),
  });
}
