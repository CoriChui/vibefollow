# TanStack Query migration

**Date:** 2026-05-26
**Owner:** kaonstudio
**Status:** in progress

## Why

The hand-rolled `apps/web/src/lib/route-cache.ts` (165 LOC) handles the read path well but lacks mutation/invalidation, dedup, polling primitives, and TTLs. Today the codebase has:

- 14 data-fetching surfaces, 5 cached, 9 uncached.
- 4 hand-rolled `setInterval` pollers (queue 10s, replies 10s, sequences 30s, DNS 30s).
- ~45 mutations, none of which trigger cache invalidation. Manual `setDraftsByTab((prev) => ...)` is repeated everywhere.
- Skeleton-flash bugs that take multiple round-trips of fixes (today's session: 4 such bugs across queue, concierge banner, replies, users).

Every new feature reintroduces the same SWR boilerplate. We're past the break-even point.

## Decisions

| | Pick | Rationale |
|---|---|---|
| Library | `@tanstack/react-query@5.100.14` | Latest stable. No v6 for React. |
| API | Classic `useQuery` / `useMutation` | Most queries are gated on `projectId`; Suspense doesn't support `enabled`. |
| AuthProvider | Keep as-is through phase 1, revisit in cleanup | Works; one mount-time `me()` fetch; widely consumed. |
| Migration unit | One surface (page) per PR | Easier to validate UX |
| Optimistic updates | Phase 1 = invalidate-on-success only | Add to draft actions later if needed |
| Polling | Per-query `refetchInterval`, `refetchIntervalInBackground: false` | Each surface owns its cadence |
| Query keys | Typed factory at `apps/web/src/lib/query-keys.ts` | Stops stringly-typed drift |
| Tests | `renderWithProviders()` helper + fresh `QueryClient` per test | Keep the `vi.mock` pattern |
| `route-cache.ts` | Run parallel, delete after last consumer migrates | Incremental landing |

## QueryClient defaults

```ts
new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 5 * 60_000,
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
      retry: 2,
    },
    mutations: { retry: 0 },
  },
});
```

## Query key conventions

```
['me']
['concierge']                                  // derived from me, but separately invalidatable
['projects']
['project', projectId]
['drafts', projectId, { status }]              // queue tabs, dashboard limit
['drafts', 'counts', projectId]                // queue tab badges
['draft', draftId]                             // detail
['replies', projectId, { intent, tone, search }]
['reply', replyId]
['tracked-users', projectId, { stage, audience, offset }]
['audiences', projectId]
['email-domain', projectId]
['insights', projectId]
['settings', projectId]
['benchmarks', projectId, range]
['benchmarks', 'by-strategy', projectId]
['sequences', projectId]
['sequence', projectId, sequenceId]
['key-actions', projectId]
['trigger-rules', projectId]
['onboarding-state', projectId]
['product-facts', projectId]
['knowledge-sources', projectId]
['api-keys', projectId]
['mcp-keys', projectId]
['voice-profile', projectId]
['usage', projectId]
['cost-summary', projectId]
['subject-ab-summary', projectId]
['billing-overview']
```

Built via typed factory:

```ts
export const qk = {
  drafts: (projectId: string, filters?: { status?: string }) =>
    filters === undefined ? ['drafts', projectId] as const : ['drafts', projectId, filters] as const,
  draftCounts: (projectId: string) => ['drafts', 'counts', projectId] as const,
  // ...
};
```

## Invalidation map

After each mutation, invalidate the following keys:

| Mutation | Invalidate |
|---|---|
| `approveDraft(id)` | `['drafts', projectId]`, `['drafts', 'counts', projectId]`, `['benchmarks', projectId]` |
| `editDraft(id, body)` | `['drafts', projectId]`, `['draft', id]` |
| `postponeDraft(id, hours)` | `['drafts', projectId]` |
| `skipDraft(id)` | `['drafts', projectId]`, `['drafts', 'counts', projectId]` |
| `approveCohort(projectId, id)` | `['drafts', projectId]`, `['drafts', 'counts', projectId]`, `['benchmarks', projectId]` |
| `skipCohort` / `sendCohortNow` / `postponeCohort` / `editCohort` | `['drafts', projectId]`, `['drafts', 'counts', projectId]` |
| `updateSettings` | `['settings', projectId]` |
| `uploadAvatar` / `removeAvatar` | `['settings', projectId]` (avatar URL is cache-busted client-side) |
| `register(emailDomain)` / `recheck` / `revalidate` | `['email-domain', projectId]` |
| `saveProductFacts` | `['product-facts', projectId]`, `['knowledge-sources', projectId]` (suggestions depend on facts) |
| `addKbSource` / `commitExtraction` | `['knowledge-sources', projectId]`, `['key-actions', projectId]` (suggestions depend on KB) |
| `createKeyAction` / `updateKeyAction` / `deleteKeyAction` | `['key-actions', projectId]`, `['benchmarks', projectId]` |
| `advanceOnboarding` | `['onboarding-state', projectId]`, `['me']` (concierge) |
| `createProject` / `updateProjectDetails` | `['projects']`, `['project', projectId]` |
| `patchTriggerRule` / `deleteTriggerRule` | `['trigger-rules', projectId]` |
| `createSequence` / `deleteSequence` / `activate` / `pause` | `['sequences', projectId]`, `['sequence', projectId, id]` |
| `addMemoryNote` / `deleteMemoryNote` | `['knowledge-sources', projectId]`, `['key-actions', projectId]` |
| `uploadCsv` / `confirmImport` | `['tracked-users', projectId]`, `['audiences', projectId]` |
| `uploadVoiceCorpus` / `clearVoiceFineTune` | `['voice-profile', projectId]` |
| `createApiKey` / `revokeApiKey` | `['api-keys', projectId]` |
| `issueMcpKey` / `revokeMcpKey` | `['mcp-keys', projectId]` |
| `cancelSubscription` / `reactivateSubscription` | `['billing-overview']` |

## Phases

| # | Surface | LOE | Output |
|---|---|---|---|
| 0 | Foundation (provider, client, keys, test helper) | 2h | `feat(web): set up TanStack Query` |
| 1 | Queue (highest churn) | 5h | `feat(web): migrate queue to TanStack Query` |
| 2 | Dashboard | 3h | `feat(web): migrate dashboard to TanStack Query` |
| 3 | Replies + Users | 3h | `feat(web): migrate replies and users to TanStack Query` |
| 4 | Benchmarks + Analytics + Strategy comparison | 2h | `feat(web): migrate benchmarks and analytics to TanStack Query` |
| 5 | Onboarding flow | 5h | `feat(web): migrate onboarding to TanStack Query` |
| 6 | Settings + Sequences + Reply detail + Misc | 3h | `feat(web): migrate settings and misc to TanStack Query` |
| 7 | Cleanup (delete `route-cache.ts`, convert AuthProvider) | 1h | `refactor(web): retire route-cache.ts` |

**Total: ~24h** spread over 5-7 working days.

## Risks + mitigations

1. **Polling thrash on background tabs** — `refetchIntervalInBackground: false` per polling query.
2. **Over-invalidation** — be specific: `['drafts', projectId, { status: 'pending' }]` rather than `['drafts']`.
3. **Cohort bulk actions** — invalidate `['drafts', projectId]` (broader); avoid per-row to minimize requests.
4. **Test fallout** — every test rendering a `useQuery`-bearing component needs the provider wrapper. Build the helper in phase 0.
5. **Cache invalidation race with polling** — invalidation enqueues a refetch; the next poll tick replaces it. No correctness issue.
6. **`enabled: !!projectId`** — every query gated; phase 0 helper file should document this convention.

## Test plan

- **Unit:** every migrated surface keeps its existing `*.test.tsx` (with the `renderWithProviders` swap).
- **Mutation tests:** add `*.mutation.test.tsx` for each new mutation hook in phase 1 — assert (a) `queryFn` called with right args, (b) the right key invalidates on success.
- **E2E (Playwright via CDP):** post-phase-7 smoke covering — login → queue tab switch (counts populate, no skeleton flash) → approve a draft (queue + dashboard reconcile) → replies filter change (cached on return) → users pagination (cached on return) → benchmarks range switch (cached on return).
