import { z } from 'zod';

export const AudiencePredicateOpSchema = z.enum([
  'eq',
  'neq',
  'in',
  'nin',
  'gt',
  'gte',
  'lt',
  'lte',
  'contains',
  'exists',
]);
export type AudiencePredicateOp = z.infer<typeof AudiencePredicateOpSchema>;

export const AudiencePredicateClauseSchema = z.object({
  field: z.string().min(1),
  op: AudiencePredicateOpSchema,
  value: z.unknown(),
});
export type AudiencePredicateClause = z.infer<typeof AudiencePredicateClauseSchema>;

export const AudiencePredicateSchema = z
  .object({
    all: z.array(AudiencePredicateClauseSchema).optional(),
    any: z.array(AudiencePredicateClauseSchema).optional(),
  })
  .refine((p) => (p.all?.length ?? 0) + (p.any?.length ?? 0) > 0, {
    message: 'predicate must have at least one clause',
  });
export type AudiencePredicate = z.infer<typeof AudiencePredicateSchema>;
