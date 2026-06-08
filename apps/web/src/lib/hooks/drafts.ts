// Draft + cohort query/mutation hooks for the queue surface.
//
// Pattern:
//   - useDrafts: per-tab list, 10s background polling, gated on projectId.
//   - useDraftCounts: per-status counts for tab badges, same cadence.
//   - useApproveDraft / useEditDraft / useSkipDraft / usePostponeDraft and
//     their cohort siblings: each invalidates the two list queries above
//     (and benchmarks on terminal transitions) so every consumer reconciles.
//
// All hooks share keys via `qk.drafts(projectId)` so a single
// `invalidateQueries({ queryKey: qk.drafts(projectId) })` after a mutation
// covers every tab + every limit variant.

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  approveDraft,
  editDraft,
  listClusterCounts,
  listDraftCounts,
  listDrafts,
  postponeDraft,
  skipDraft,
  type Draft,
  type DraftsListResponse,
} from '@/lib/drafts-client';
import {
  approveCohort,
  editCohort,
  postponeCohort,
  sendCohortNow,
  skipCohort,
} from '@/lib/cohort-actions-client';
import { qk } from '@/lib/query-keys';

const QUEUE_POLL_MS = 10_000;

export interface UseDraftsOptions {
  /** Tab filter — passed straight through to the API as `status`. */
  status?: string;
  /** Page size; defaults to 50 for the queue. */
  limit?: number;
  /** When false, the hook does not fetch. Use when projectId is null. */
  enabled?: boolean;
  /** Override polling cadence; pass 0/false to disable. */
  refetchInterval?: number | false;
}

/**
 * Per-tab drafts list query.
 *
 * The key is `['drafts', projectId, { status, limit }]` so the dashboard's
 * unfiltered list and the queue's per-tab list share project-scoped
 * invalidation but have independent caches.
 */
export function useDrafts(projectId: string | null, options: UseDraftsOptions = {}) {
  const { status, limit = 50, enabled = true, refetchInterval = QUEUE_POLL_MS } = options;
  return useQuery({
    queryKey: qk.drafts(projectId ?? '__no_project__', { status, limit }),
    queryFn: () => {
      if (projectId === null) throw new Error('useDrafts called without projectId');
      return listDrafts(projectId, status === undefined ? { limit } : { status, limit });
    },
    enabled: enabled && projectId !== null,
    refetchInterval,
    refetchIntervalInBackground: false,
  });
}

/**
 * Paginated drafts list — used by the queue surface where a project can
 * easily have 100+ drafts in a single status (e.g. a freshly-seeded user
 * base hitting the welcome rule). Loads one page at a time, append-only.
 *
 * Page size is 50 (the API hard-caps at 100; 50 keeps the per-poll roundtrip
 * cheap while we have the polling cadence cranked to every 10s). Each poll
 * refetches every loaded page — fine up to a few hundred items, which is
 * the realistic ceiling for a single status tab.
 *
 * Shares the `qk.drafts(projectId)` key prefix with `useDrafts` so a single
 * `invalidateQueries({ queryKey: qk.drafts(projectId) })` reconciles every
 * consumer including this one.
 */
export function useDraftsInfinite(projectId: string | null, options: UseDraftsOptions = {}) {
  const { status, limit = 50, enabled = true, refetchInterval = QUEUE_POLL_MS } = options;
  return useInfiniteQuery({
    queryKey: qk.drafts(projectId ?? '__no_project__', { status, limit, infinite: true }),
    queryFn: ({ pageParam }: { pageParam: number }) => {
      if (projectId === null) throw new Error('useDraftsInfinite called without projectId');
      const params =
        status === undefined ? { limit, offset: pageParam } : { status, limit, offset: pageParam };
      return listDrafts(projectId, params);
    },
    initialPageParam: 0,
    getNextPageParam: (lastPage: DraftsListResponse) => {
      const { total, offset, limit: pageLimit } = lastPage.meta.pagination;
      const nextOffset = offset + pageLimit;
      return nextOffset < total ? nextOffset : undefined;
    },
    enabled: enabled && projectId !== null,
    refetchInterval,
    refetchIntervalInBackground: false,
  });
}

/**
 * Per-status counts for the queue tab badges. One round-trip on mount + on
 * each poll tick, so badges populate before the founder clicks each tab.
 */
export function useDraftCounts(
  projectId: string | null,
  refetchInterval: number | false = QUEUE_POLL_MS,
) {
  return useQuery({
    queryKey: qk.draftCounts(projectId ?? '__no_project__'),
    queryFn: () => {
      if (projectId === null) throw new Error('useDraftCounts called without projectId');
      return listDraftCounts(projectId);
    },
    enabled: projectId !== null,
    refetchInterval,
    refetchIntervalInBackground: false,
  });
}

/**
 * Per (triggerRule, status) counts — the true cohort total behind each queue
 * cluster card. Same 10s cadence as the list/badge queries.
 */
export function useClusterCounts(
  projectId: string | null,
  refetchInterval: number | false = QUEUE_POLL_MS,
) {
  return useQuery({
    queryKey: qk.clusterCounts(projectId ?? '__no_project__'),
    queryFn: () => {
      if (projectId === null) throw new Error('useClusterCounts called without projectId');
      return listClusterCounts(projectId);
    },
    enabled: projectId !== null,
    refetchInterval,
    refetchIntervalInBackground: false,
  });
}

// ── Mutations ───────────────────────────────────────────────────────────────

/**
 * Invalidate everything that depends on draft state for the given project.
 * Cohort actions and per-draft actions all share this — benchmarks too,
 * since terminal transitions (sent / skipped / approved) move the needles.
 */
function invalidateDraftSurfaces(
  queryClient: ReturnType<typeof useQueryClient>,
  projectId: string,
) {
  void queryClient.invalidateQueries({ queryKey: qk.drafts(projectId) });
  void queryClient.invalidateQueries({ queryKey: qk.draftCounts(projectId) });
  // Benchmarks key uses range as the third element; invalidate all of them.
  void queryClient.invalidateQueries({ queryKey: ['benchmarks', projectId] });
}

export function useApproveDraft(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (draftId: string) => approveDraft(draftId),
    onSuccess: (_data, draftId) => {
      invalidateDraftSurfaces(qc, projectId);
      void qc.invalidateQueries({ queryKey: qk.draft(draftId) });
    },
  });
}

export interface EditDraftInput {
  id: string;
  body: {
    subject?: string;
    bodyHtml?: string;
    bodyText?: string;
    ctaText?: string;
    ctaUrl?: string;
  };
}

export function useEditDraft(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: EditDraftInput) => editDraft(id, body),
    onSuccess: (_data, { id }) => {
      invalidateDraftSurfaces(qc, projectId);
      void qc.invalidateQueries({ queryKey: qk.draft(id) });
    },
  });
}

export interface PostponeDraftInput {
  id: string;
  hours: 1 | 2 | 3 | 4 | 8 | 24;
}

export function usePostponeDraft(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, hours }: PostponeDraftInput) => postponeDraft(id, hours),
    onSuccess: () => invalidateDraftSurfaces(qc, projectId),
  });
}

export function useSkipDraft(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (draftId: string) => skipDraft(draftId),
    onSuccess: () => invalidateDraftSurfaces(qc, projectId),
  });
}

// ── Cohort mutations ────────────────────────────────────────────────────────

export function useApproveCohort(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (cohortDraftId: string) => approveCohort(projectId, cohortDraftId),
    onSuccess: () => invalidateDraftSurfaces(qc, projectId),
  });
}

export function useSkipCohort(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (cohortDraftId: string) => skipCohort(projectId, cohortDraftId),
    onSuccess: () => invalidateDraftSurfaces(qc, projectId),
  });
}

export function useSendCohortNow(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (cohortDraftId: string) => sendCohortNow(projectId, cohortDraftId),
    onSuccess: () => invalidateDraftSurfaces(qc, projectId),
  });
}

export interface PostponeCohortInput {
  cohortDraftId: string;
  hours: 1 | 2 | 3 | 4 | 8 | 24;
}

export function usePostponeCohort(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ cohortDraftId, hours }: PostponeCohortInput) =>
      postponeCohort(projectId, cohortDraftId, hours),
    onSuccess: () => invalidateDraftSurfaces(qc, projectId),
  });
}

export interface EditCohortInput {
  cohortDraftId: string;
  patch: {
    subjectTemplate?: string;
    bodyTextTemplate?: string;
    bodyHtmlTemplate?: string;
  };
}

export function useEditCohort(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ cohortDraftId, patch }: EditCohortInput) =>
      editCohort(projectId, cohortDraftId, patch),
    onSuccess: () => invalidateDraftSurfaces(qc, projectId),
  });
}

// Re-export the Draft type so call sites don't import from the client AND the
// hook — the hook is the public surface now.
export type { Draft };
