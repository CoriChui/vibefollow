/**
 * DSL types — Zod schemas for the custom_segment predicate DSL.
 *
 * This is a closed allowlist: every Zod object is `.strict()`.
 * Unknown fields or unsupported operators are rejected at parse time.
 */

import { z } from 'zod';
import { LifecycleStage } from '@prisma/client';

// ---------------------------------------------------------------------------
// Scalar enums
// ---------------------------------------------------------------------------

const lifecycleStageEnum = z.nativeEnum(LifecycleStage);
const planIntervalEnum = z.enum(['monthly', 'yearly', 'lifetime']);

// ---------------------------------------------------------------------------
// Per-field predicates
// ---------------------------------------------------------------------------

const lifecycleStagePredicate = z.union([
  z.object({ in: z.array(lifecycleStageEnum).min(1) }).strict(),
  z.object({ eq: lifecycleStageEnum }).strict(),
]);

const planIntervalPredicate = z.union([
  z.object({ in: z.array(planIntervalEnum).min(1) }).strict(),
  z.object({ eq: planIntervalEnum }).strict(),
]);

const lastEventAtPredicate = z.union([
  z.object({ olderThanDays: z.number().int().positive() }).strict(),
  z.object({ newerThanDays: z.number().int().positive() }).strict(),
]);

const planMrrPredicate = z.union([
  z.object({ gt: z.number() }).strict(),
  z.object({ gte: z.number() }).strict(),
  z.object({ lt: z.number() }).strict(),
  z.object({ lte: z.number() }).strict(),
  z.object({ eq: z.number() }).strict(),
]);

const traitsValuePredicate = z.union([
  z.object({ eq: z.union([z.string(), z.number(), z.boolean()]) }).strict(),
  z.object({ in: z.array(z.union([z.string(), z.number(), z.boolean()])).min(1) }).strict(),
]);

const traitsPredicate = z.record(z.string(), traitsValuePredicate);

const hasKeyActionPredicate = z.union([
  z.object({ gte: z.number().int().nonnegative() }).strict(),
  z.object({ lt: z.number().int().nonnegative() }).strict(),
  z.object({ eq: z.number().int().nonnegative() }).strict(),
]);

const manuallyDisabledPredicate = z.object({ eq: z.boolean() }).strict();

// ---------------------------------------------------------------------------
// Root DSL schema
// ---------------------------------------------------------------------------

export const PredicateDsl = z
  .object({
    lifecycleStage: lifecycleStagePredicate.optional(),
    planInterval: planIntervalPredicate.optional(),
    lastEventAt: lastEventAtPredicate.optional(),
    planMrr: planMrrPredicate.optional(),
    traits: traitsPredicate.optional(),
    hasKeyAction: hasKeyActionPredicate.optional(),
    manuallyDisabled: manuallyDisabledPredicate.optional(),
  })
  .strict();

export type PredicateDslType = z.infer<typeof PredicateDsl>;
