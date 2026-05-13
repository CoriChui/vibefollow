/**
 * af_list_metrics tool
 *
 * Returns the catalogue of metrics × dimensions × ranges × filters the
 * agent can compose into a single af_query_metric call. Stateless;
 * fast; cacheable. Read-only.
 *
 * Destructive: false · ConfirmationRequired: false · Scopes: ['read:*']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afListMetricsTool = defineTool({
  name: 'af_list_metrics',
  description:
    'List the available metrics, dimensions, ranges, and filters for analytics queries. ' +
    'Call this BEFORE af_query_metric so you know which metric / dimensions / range keys are ' +
    'valid. Returns the full catalogue; cache the result for the rest of the conversation.',
  destructive: false,
  confirmationRequired: false,
  idempotencyRequired: false,
  scopes: ['read:*'] as const,
  inputSchema: z.object({}),
  handler: (_args, ctx) => {
    const services = ctx.services as ChatToolServices;
    if (!services.metricsCatalogue) {
      return Promise.reject(new Error('metricsCatalogue not wired into ChatToolServices'));
    }
    return Promise.resolve(services.metricsCatalogue.listCatalogue());
  },
});
