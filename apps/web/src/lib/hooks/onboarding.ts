// Onboarding-flow query + mutation hooks.
//
// Phase 5 of the TanStack Query migration. The wizard touches product
// facts, KB sources, key actions, API keys, email domain, and the
// onboarding-state advance endpoint — each gets its own hook so the
// per-step screens can stop hand-rolling fetch + useState boilerplate.
//
// Cascading invalidations are intentional: KB suggestions depend on
// product facts; key-action suggestions depend on KB content; benchmarks
// depend on key actions. A single mutation triggers a chain of refetches.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getOnboardingState,
  advanceOnboarding,
  type OnboardingState,
} from '@/lib/onboarding-state-client';
import {
  fetchProductFacts,
  saveProductFacts,
  autoImportProductFacts,
  addKbSource,
  listKeyActions,
  createKeyAction,
  updateKeyAction,
  deleteKeyAction,
  suggestKeyActions,
  createApiKey,
  type ProductFacts,
  type KeyAction,
  type ApiKey,
} from '@/lib/onboarding-client';
import {
  register as registerEmailDomain,
  recheck as recheckEmailDomain,
  revalidate as revalidateEmailDomain,
  type EmailDomain,
} from '@/lib/email-domain-client';
import { qk } from '@/lib/query-keys';

// ── Onboarding state ────────────────────────────────────────────────────────

export function useOnboardingState(projectId: string | null) {
  return useQuery({
    queryKey: qk.onboardingState(projectId ?? '__no_project__'),
    queryFn: () => {
      if (projectId === null) throw new Error('useOnboardingState called without projectId');
      return getOnboardingState(projectId);
    },
    enabled: projectId !== null,
  });
}

export function useAdvanceOnboarding(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (toStep: number) => advanceOnboarding(projectId, toStep),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.onboardingState(projectId) });
      // The concierge feed in /me also reflects step progression.
      void qc.invalidateQueries({ queryKey: qk.me() });
    },
  });
}

// ── Product facts ──────────────────────────────────────────────────────────

export function useProductFacts(projectId: string | null) {
  return useQuery({
    queryKey: qk.productFacts(projectId ?? '__no_project__'),
    queryFn: () => {
      if (projectId === null) throw new Error('useProductFacts called without projectId');
      return fetchProductFacts(projectId);
    },
    enabled: projectId !== null,
  });
}

export function useSaveProductFacts(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (facts: ProductFacts) => saveProductFacts(projectId, facts),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.productFacts(projectId) });
      // KB suggestions depend on product facts — cascade the refresh.
      void qc.invalidateQueries({ queryKey: qk.knowledgeSources(projectId) });
    },
  });
}

export function useAutoImportProductFacts(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (homepageUrl: string) => autoImportProductFacts(projectId, homepageUrl),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.productFacts(projectId) });
    },
  });
}

// ── KB sources ─────────────────────────────────────────────────────────────

export function useAddKbSource(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (url: string) => addKbSource(projectId, url),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.knowledgeSources(projectId) });
      // Key-action suggestions depend on KB content.
      void qc.invalidateQueries({ queryKey: qk.keyActions(projectId) });
    },
  });
}

// ── Key actions ────────────────────────────────────────────────────────────

export function useKeyActions(projectId: string | null) {
  return useQuery({
    queryKey: qk.keyActions(projectId ?? '__no_project__'),
    queryFn: () => {
      if (projectId === null) throw new Error('useKeyActions called without projectId');
      return listKeyActions(projectId);
    },
    enabled: projectId !== null,
  });
}

export interface CreateKeyActionInput {
  name: string;
  eventNames: string[];
  weight?: number;
  requiredCount?: number;
  isConversion?: boolean;
}

export function useCreateKeyAction(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateKeyActionInput) => createKeyAction(projectId, input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.keyActions(projectId) });
      void qc.invalidateQueries({ queryKey: ['benchmarks', projectId] });
    },
  });
}

export interface UpdateKeyActionInput {
  id: string;
  patch: { name?: string; weight?: number; requiredCount?: number; isConversion?: boolean };
}

export function useUpdateKeyAction(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: UpdateKeyActionInput) => updateKeyAction(projectId, id, patch),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.keyActions(projectId) });
      void qc.invalidateQueries({ queryKey: ['benchmarks', projectId] });
    },
  });
}

export function useDeleteKeyAction(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteKeyAction(projectId, id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.keyActions(projectId) });
      void qc.invalidateQueries({ queryKey: ['benchmarks', projectId] });
    },
  });
}

export function useSuggestKeyActions(projectId: string) {
  return useMutation({
    mutationFn: () => suggestKeyActions(projectId),
    // No invalidation — this is a read-only AI endpoint that returns
    // suggestions for the founder to choose from. Persisting them
    // (via useCreateKeyAction) is what flips the cache.
  });
}

// ── API keys ───────────────────────────────────────────────────────────────

export function useCreateApiKey(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => createApiKey(projectId, name),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.apiKeys(projectId) });
    },
  });
}

// ── Email domain (mutations only — useEmailDomain is in ./email-domain) ───

export function useRegisterEmailDomain(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (domain: string) => registerEmailDomain(projectId, { domain }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.emailDomain(projectId) });
    },
  });
}

export function useRecheckEmailDomain(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => recheckEmailDomain(projectId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.emailDomain(projectId) });
    },
  });
}

export function useRevalidateEmailDomain(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => revalidateEmailDomain(projectId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.emailDomain(projectId) });
    },
  });
}

export type { OnboardingState, ProductFacts, KeyAction, ApiKey, EmailDomain };
