/**
 * af_query_metric tool
 *
 * Computes one metric over the active project for a date range, optionally
 * grouped by one or more dimensions and filtered by trigger_rule /
 * generation_strategy / model. Single entry point for all analytics
 * questions — replaces a dozen single-purpose tools.
 *
 * Returns rows ordered by dimension values + a `total` aggregate.
 *
 * Destructive: false · ConfirmationRequired: false · Scopes: ['read:*']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

const MetricEnum = z.enum([
  'sends',
  'delivered',
  'opened',
  'clicked',
  'bounced',
  'complained',
  'unique_recipients',
  'ai_cost_micro_usd',
  'llm_input_tokens',
  'llm_output_tokens',
]);
const DimensionEnum = z.enum([
  'trigger_rule',
  'generation_strategy',
  'status',
  'day',
  'week',
  'month',
  'model',
]);
const RangeEnum = z.enum(['7d', '30d', '90d', 'mtd', 'all']);

export const afQueryMetricTool = defineTool({
  name: 'af_query_metric',
  description:
    'Query one metric over the active project, optionally grouped by 1-3 dimensions and ' +
    'filtered by trigger_rule / generation_strategy / model. Returns rows + total. ' +
    'EXAMPLE: { metric: "opened", dimensions: ["trigger_rule"], range: "30d" } → opened ' +
    'count per trigger rule for the last 30 days. ' +
    'For RATES, request the numerator + denominator separately and divide in your answer ' +
    '(e.g. open_rate = opened / delivered for the same range). Call af_list_metrics first if ' +
    "you're unsure which keys are valid.",
  destructive: false,
  confirmationRequired: false,
  idempotencyRequired: false,
  scopes: ['read:*'] as const,
  inputSchema: z.object({
    metric: MetricEnum.describe('One of the catalogue metric keys.'),
    dimensions: z
      .array(DimensionEnum)
      .max(3)
      .optional()
      .describe('Up to 3 dimensions to group by. Omit for a single overall number.'),
    range: RangeEnum.describe('Date range: 7d / 30d / 90d / mtd / all.'),
    filters: z
      .object({
        trigger_rule: z.string().optional(),
        generation_strategy: z.string().optional(),
        model: z.string().optional(),
      })
      .optional(),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    if (!services.metricsCatalogue) {
      throw new Error('metricsCatalogue not wired into ChatToolServices');
    }
    return services.metricsCatalogue.query(ctx.projectId, {
      metric: args.metric,
      dimensions: args.dimensions,
      range: args.range,
      filters: args.filters,
    });
  },
});
