/**
 * CustomSegmentRule matcher.
 *
 * Evaluates a founder-defined custom_segment rule using the DSL compiler.
 * The predicate stored in TriggerRuleConfig.predicateJson is compiled into a
 * Prisma TrackedUserWhereInput via compilePredicate() and used for a findMany
 * query. Standard guards (manuallyDisabled=false, negativelyRepliedAt=null) are
 * always injected by the compiler regardless of the caller's input.
 *
 * Hard cap: at most 1000 users returned per tick to prevent runaway selects.
 */

import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../database/prisma.service.js';
import { compilePredicate } from '../../../trigger-rules/dsl/compile-predicate.js';
import type { StandardMatcherCtx, RuleMatch } from './index.js';

export async function customSegmentMatcher(ctx: StandardMatcherCtx): Promise<RuleMatch[]> {
  const compiled = compilePredicate(ctx.predicate);

  // compilePredicate always returns `{ AND: [...] }` at the top level.
  const compiledAnd = (compiled.where as { AND: Prisma.TrackedUserWhereInput[] }).AND;

  const users = await (ctx.prisma as PrismaService).trackedUser.findMany({
    where: {
      projectId: ctx.projectId,
      AND: compiledAnd,
    },
    select: { id: true },
    take: 1000,
  });

  return users.map((u) => ({
    trackedUserId: u.id,
    ruleName: 'custom_segment',
  }));
}
