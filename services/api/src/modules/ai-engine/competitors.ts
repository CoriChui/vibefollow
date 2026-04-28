/**
 * Competitor list for draft content validation.
 *
 * v0: empty list — the validateDraftContent function gracefully no-ops when
 * this list is empty, so no competitor-mention checks fire until competitors
 * are configured.
 *
 * DEFERRED: A per-project `competitor_list` field will be added to the Setting
 * model in a later release, allowing each project to define its own list. Until
 * then, this constant is the single source of truth.
 */
export const COMPETITORS: readonly string[] = [];
