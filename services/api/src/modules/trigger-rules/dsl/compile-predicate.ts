/**
 * compile-predicate.ts
 *
 * Converts a raw PredicateDsl object into a Prisma TrackedUserWhereInput that is:
 *   - Safe (only closed-allowlist operators, validated by Zod).
 *   - Indexed (throws NeedsIndexWarning if no indexed field is referenced).
 *   - Guarded (always injects manuallyDisabled=false + negativelyRepliedAt=null + suppressTriggersUntil=null).
 *
 * This is a pure function — it does not touch the database or any NestJS provider.
 */

import { Prisma } from '@prisma/client';
import { DateTime } from 'luxon';
import { PredicateDsl, type PredicateDslType } from './dsl-types.js';

// ---------------------------------------------------------------------------
// Error
// ---------------------------------------------------------------------------

export class NeedsIndexWarning extends Error {
  public readonly reason: string;

  constructor(reason: string) {
    super(`needs_index_warning: ${reason}`);
    this.reason = reason;
    this.name = 'NeedsIndexWarning';
  }
}

/**
 * Thrown when a predicate references a DSL field that the Stage A
 * compiler accepts at parse time but cannot enforce in SQL. Stage B
 * will wire the post-filter / subquery; until then surfacing the
 * limitation loudly is better than silently returning unfiltered
 * cohorts.
 */
export class UnsupportedDslFieldError extends Error {
  public readonly field: string;

  constructor(field: string, hint: string) {
    super(`unsupported_dsl_field: ${field} — ${hint}`);
    this.field = field;
    this.name = 'UnsupportedDslFieldError';
  }
}

// ---------------------------------------------------------------------------
// Result type
// ---------------------------------------------------------------------------

export type CompileResult = {
  where: Prisma.TrackedUserWhereInput;
  indexedFields: string[];
  warnings: string[];
};

// ---------------------------------------------------------------------------
// Compiler
// ---------------------------------------------------------------------------

/**
 * Parses `input` through the PredicateDsl Zod schema and returns a Prisma
 * `TrackedUserWhereInput` with standard guards always present.
 *
 * Throws:
 *   - `ZodError` if `input` fails validation (unknown fields / operators).
 *   - `NeedsIndexWarning` if the predicate references no indexed field.
 */
export function compilePredicate(input: unknown): CompileResult {
  const dsl: PredicateDslType = PredicateDsl.parse(input);

  const ands: Prisma.TrackedUserWhereInput[] = [];
  const indexedFields: string[] = [];
  const warnings: string[] = [];

  // -------------------------------------------------------------------------
  // lifecycleStage (indexed: project_id, lifecycle_stage)
  // -------------------------------------------------------------------------
  if (dsl.lifecycleStage !== undefined) {
    if ('in' in dsl.lifecycleStage) {
      ands.push({ lifecycleStage: { in: dsl.lifecycleStage.in } });
    } else {
      ands.push({ lifecycleStage: dsl.lifecycleStage.eq });
    }
    indexedFields.push('lifecycleStage');
  }

  // -------------------------------------------------------------------------
  // planInterval (indexed: project_id, plan_interval)
  // -------------------------------------------------------------------------
  if (dsl.planInterval !== undefined) {
    if ('in' in dsl.planInterval) {
      ands.push({ planInterval: { in: dsl.planInterval.in } });
    } else {
      ands.push({ planInterval: dsl.planInterval.eq });
    }
    indexedFields.push('planInterval');
  }

  // -------------------------------------------------------------------------
  // lastEventAt (indexed: project_id, last_event_at)
  // -------------------------------------------------------------------------
  if (dsl.lastEventAt !== undefined) {
    const now = DateTime.utc();
    if ('olderThanDays' in dsl.lastEventAt) {
      const threshold = now.minus({ days: dsl.lastEventAt.olderThanDays }).toJSDate();
      ands.push({ lastEventAt: { lt: threshold } });
    } else {
      const threshold = now.minus({ days: dsl.lastEventAt.newerThanDays }).toJSDate();
      ands.push({ lastEventAt: { gte: threshold } });
    }
    indexedFields.push('lastEventAt');
  }

  // -------------------------------------------------------------------------
  // planMrr (indexed: project_id, plan_mrr)
  // -------------------------------------------------------------------------
  if (dsl.planMrr !== undefined) {
    // dsl.planMrr is one of { gt | gte | lt | lte | eq } (exactly one key per
    // the strict Zod union).
    const op = Object.keys(dsl.planMrr)[0] as keyof typeof dsl.planMrr;
    const value = dsl.planMrr[op] as number;
    ands.push({ planMrr: { [op]: value } });
    indexedFields.push('planMrr');
  }

  // -------------------------------------------------------------------------
  // traits (JSON path — NOT indexed; warns when used alone)
  // -------------------------------------------------------------------------
  if (dsl.traits !== undefined) {
    for (const [key, val] of Object.entries(dsl.traits)) {
      if ('eq' in val) {
        ands.push({
          traits: { path: [key], equals: val.eq as Prisma.InputJsonValue },
        });
      } else {
        // Prisma jsonb `path + array_contains` — iterate possible values.
        // Prisma supports `array_contains` for jsonb path but not `in`.
        // Model the OR manually.
        ands.push({
          OR: val.in.map((v) => ({
            traits: { path: [key], equals: v },
          })),
        });
      }
    }
    // traits is not indexed — note it but do not add to indexedFields.
    warnings.push(
      'traits filter is not covered by a dedicated index; combine with an indexed field',
    );
  }

  // -------------------------------------------------------------------------
  // hasKeyAction — Stage A NOT IMPLEMENTED.
  //
  // The DSL accepts this field for forward-compat with the Stage B custom-
  // segment matcher (which will post-filter via a subquery against
  // key_actions). Stage A has no post-filter step, so silently accepting
  // the clause would return an unfiltered cohort — a critical contract
  // violation. Throw a clear error instead so callers know the field is
  // unsupported until Stage B ships.
  // -------------------------------------------------------------------------
  if (dsl.hasKeyAction !== undefined) {
    throw new UnsupportedDslFieldError(
      'hasKeyAction',
      'Stage A compiler cannot post-filter by key-action count yet; ' +
        'remove the clause or wait for Stage B (custom-segment matcher)',
    );
  }

  // -------------------------------------------------------------------------
  // manuallyDisabled — override only if caller explicitly requests eq:true.
  // Standard guard (false) is always injected AFTER this block.
  // The DSL field exists for documentation / future REST use; in practice
  // the guard below makes manuallyDisabled:eq:true a no-op (returns empty).
  // -------------------------------------------------------------------------
  // (no ands.push here; the standard guard below covers the normal case.)

  // -------------------------------------------------------------------------
  // Standard guards — ALWAYS injected regardless of caller input.
  // -------------------------------------------------------------------------
  ands.push({ manuallyDisabled: false });
  ands.push({ negativelyRepliedAt: null });
  // Bulk-imported users carry a suppression flag when the founder didn't
  // opt in to firing trigger emails. Cleared automatically on the first
  // real (non-import) event ingest — see IngestService.applyEventCreate.
  ands.push({ suppressTriggersUntil: null });

  // -------------------------------------------------------------------------
  // Index check
  // -------------------------------------------------------------------------
  if (indexedFields.length === 0) {
    throw new NeedsIndexWarning(
      'predicate references no indexed field — would full-table scan. Add at least one of: ' +
        'lifecycleStage, planInterval, lastEventAt, planMrr',
    );
  }

  return {
    where: { AND: ands },
    indexedFields,
    warnings,
  };
}
