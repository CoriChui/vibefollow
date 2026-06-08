// Typed query-key factory.
//
// Why: hand-rolling cache keys as strings (`replies.${pid}.${intent}...`) drifts
// fast — a typo in one consumer silently caches under the wrong bucket. This
// factory gives us autocomplete + structural keys + `invalidateQueries({
// queryKey: qk.drafts(projectId) })` ergonomics.
//
// Convention: every key is a tuple starting with the entity name. Add filters
// as the last element (an object) so `invalidateQueries({ queryKey: ['drafts',
// projectId] })` invalidates ALL drafts queries for that project, regardless of
// filter — which is usually what you want after a mutation.

export const qk = {
  // ── Auth ───────────────────────────────────────────────────────────────────
  me: () => ['me'] as const,
  concierge: () => ['concierge'] as const,

  // ── Projects ───────────────────────────────────────────────────────────────
  projects: () => ['projects'] as const,
  project: (projectId: string) => ['project', projectId] as const,
  billingOverview: () => ['billing-overview'] as const,

  // ── Drafts / queue ─────────────────────────────────────────────────────────
  drafts: (projectId: string, filters?: { status?: string; limit?: number; infinite?: boolean }) =>
    filters === undefined
      ? (['drafts', projectId] as const)
      : (['drafts', projectId, filters] as const),
  draftCounts: (projectId: string) => ['drafts', 'counts', projectId] as const,
  clusterCounts: (projectId: string) => ['drafts', projectId, 'cluster-counts'] as const,
  draft: (draftId: string) => ['draft', draftId] as const,

  // ── Replies ────────────────────────────────────────────────────────────────
  replies: (
    projectId: string,
    filters?: { intent?: string; tone?: string; search?: string; limit?: number },
  ) =>
    filters === undefined
      ? (['replies', projectId] as const)
      : (['replies', projectId, filters] as const),
  reply: (replyId: string) => ['reply', replyId] as const,

  // ── Users + audiences ──────────────────────────────────────────────────────
  trackedUsers: (
    projectId: string,
    filters?: { stage?: string; audience?: string; offset?: number; limit?: number },
  ) =>
    filters === undefined
      ? (['tracked-users', projectId] as const)
      : (['tracked-users', projectId, filters] as const),
  audiences: (projectId: string) => ['audiences', projectId] as const,

  // ── Project state ──────────────────────────────────────────────────────────
  emailDomain: (projectId: string) => ['email-domain', projectId] as const,
  insights: (projectId: string) => ['insights', projectId] as const,
  settings: (projectId: string) => ['settings', projectId] as const,
  onboardingState: (projectId: string) => ['onboarding-state', projectId] as const,
  productFacts: (projectId: string) => ['product-facts', projectId] as const,
  knowledgeSources: (projectId: string) => ['knowledge-sources', projectId] as const,
  keyActions: (projectId: string) => ['key-actions', projectId] as const,
  triggerRules: (projectId: string) => ['trigger-rules', projectId] as const,
  voiceProfile: (projectId: string) => ['voice-profile', projectId] as const,
  apiKeys: (projectId: string) => ['api-keys', projectId] as const,
  mcpKeys: (projectId: string) => ['mcp-keys', projectId] as const,

  // ── Benchmarks / analytics ────────────────────────────────────────────────
  benchmarks: (projectId: string, range: string) => ['benchmarks', projectId, range] as const,
  benchmarksByStrategy: (projectId: string) => ['benchmarks', 'by-strategy', projectId] as const,
  usage: (projectId: string) => ['usage', projectId] as const,
  costSummary: (projectId: string) => ['cost-summary', projectId] as const,
  subjectAbSummary: (projectId: string) => ['subject-ab-summary', projectId] as const,

  // ── Onboarding ─────────────────────────────────────────────────────────────
  starterEmails: (projectId: string) => ['starter-emails', projectId] as const,
  importStatus: (projectId: string) => ['import-status', projectId] as const,
  brandProfile: (projectId: string) => ['brand-profile', projectId] as const,

  // ── Stripe ─────────────────────────────────────────────────────────────────
  stripeConnection: (projectId: string) => ['stripe-connection', projectId] as const,

  // ── Sequences ──────────────────────────────────────────────────────────────
  sequences: (projectId: string) => ['sequences', projectId] as const,
  sequence: (projectId: string, sequenceId: string) => ['sequence', projectId, sequenceId] as const,
};
