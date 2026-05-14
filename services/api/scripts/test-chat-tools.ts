/**
 * Dev-only: exercise every new read tool against the live DB by calling its
 * handler directly with a hand-built context. No NestJS bootstrap, no agent
 * loop — just verifies each tool's Prisma query and response shape.
 *
 * Usage:
 *   pnpm --filter @ai-revenue-manager/api exec tsx scripts/test-chat-tools.ts
 *
 * Exits non-zero on the first failing case so the script doubles as a smoke
 * test in CI later.
 */

import { PrismaClient } from '@prisma/client';
import { afListDraftsTool } from '../src/modules/chat/tools/af-list-drafts.tool.js';
import { afListRepliesTool } from '../src/modules/chat/tools/af-list-replies.tool.js';
import { afGetReplyThreadTool } from '../src/modules/chat/tools/af-get-reply-thread.tool.js';
import { afListSequencesTool } from '../src/modules/chat/tools/af-list-sequences.tool.js';
import { afListTriggerRulesTool } from '../src/modules/chat/tools/af-list-trigger-rules.tool.js';
import { afGetSettingsTool } from '../src/modules/chat/tools/af-get-settings.tool.js';
import { afGetBrandProfileTool } from '../src/modules/chat/tools/af-get-brand-profile.tool.js';
import { afGetEmailDomainTool } from '../src/modules/chat/tools/af-get-email-domain.tool.js';
import { afListKeyActionsTool } from '../src/modules/chat/tools/af-list-key-actions.tool.js';
import { afListEventsTool } from '../src/modules/chat/tools/af-list-events.tool.js';
import { afListAgentActionsTool } from '../src/modules/chat/tools/af-list-agent-actions.tool.js';
import { afListApiKeysTool } from '../src/modules/chat/tools/af-list-api-keys.tool.js';
import { afListProjectsTool } from '../src/modules/chat/tools/af-list-projects.tool.js';
import { afListInsightsTool } from '../src/modules/chat/tools/af-list-insights.tool.js';
import { afListMetricsTool } from '../src/modules/chat/tools/af-list-metrics.tool.js';
import { afQueryMetricTool } from '../src/modules/chat/tools/af-query-metric.tool.js';
import { InsightsService } from '../src/modules/insights/insights.service.js';
import { MetricsCatalogueService } from '../src/modules/chat/metrics-catalogue.service.js';

const STARTCLAW_PROJECT_ID = '0f81b757-c121-452c-a4a6-3d2662675f49';
const FOUNDER_ID = 'd434500e-200b-44bf-b5f8-e36185e1c06b';

const prisma = new PrismaClient();
const insightsService = new InsightsService(prisma as never);
const metricsCatalogue = new MetricsCatalogueService(prisma as never);

const ctx = {
  projectId: STARTCLAW_PROJECT_ID,
  founderId: FOUNDER_ID,
  executorKind: 'in-process' as const,
  services: {
    prisma,
    insightsService,
    metricsCatalogue,
  },
};

interface TestCase {
  label: string;
  tool: { name: string; handler: (args: unknown, ctx: unknown) => Promise<unknown> };
  args: unknown;
  /** Optional sanity check on the returned shape. Throws to fail. */
  assert?: (result: unknown) => void;
}

const cases: TestCase[] = [
  {
    label: 'af_list_drafts (no filter)',
    tool: afListDraftsTool,
    args: {},
    assert: (r) => {
      const v = r as { total: number; byStatus: Record<string, number>; samples: unknown[] };
      if (typeof v.total !== 'number') throw new Error('total not number');
      if (typeof v.byStatus !== 'object') throw new Error('byStatus not object');
    },
  },
  {
    label: 'af_list_drafts (status=pending)',
    tool: afListDraftsTool,
    args: { status: 'pending', limit: 3 },
  },
  {
    label: 'af_list_drafts (failingOnly=true)',
    tool: afListDraftsTool,
    args: { failingOnly: true, limit: 3 },
  },
  {
    label: 'af_list_replies (no filter)',
    tool: afListRepliesTool,
    args: {},
  },
  {
    label: 'af_list_replies (search=test)',
    tool: afListRepliesTool,
    args: { search: 'test', limit: 3 },
  },
  {
    label: 'af_list_sequences',
    tool: afListSequencesTool,
    args: {},
  },
  {
    label: 'af_list_trigger_rules',
    tool: afListTriggerRulesTool,
    args: {},
    assert: (r) => {
      const v = r as { total: number };
      if (v.total < 1) throw new Error('expected at least 1 standard rule');
    },
  },
  {
    label: 'af_list_trigger_rules (enabled=true)',
    tool: afListTriggerRulesTool,
    args: { enabled: true },
  },
  {
    label: 'af_get_settings',
    tool: afGetSettingsTool,
    args: {},
    assert: (r) => {
      const v = r as { deadlineHours?: number };
      if (typeof v.deadlineHours !== 'number') throw new Error('deadlineHours missing');
    },
  },
  {
    label: 'af_get_brand_profile',
    tool: afGetBrandProfileTool,
    args: {},
  },
  {
    label: 'af_get_email_domain',
    tool: afGetEmailDomainTool,
    args: {},
  },
  {
    label: 'af_list_key_actions',
    tool: afListKeyActionsTool,
    args: {},
  },
  {
    label: 'af_list_events (last 24h)',
    tool: afListEventsTool,
    args: { sinceHours: 24, limit: 5 },
  },
  {
    label: 'af_list_events (name=signup)',
    tool: afListEventsTool,
    args: { name: 'signup', limit: 5 },
  },
  {
    label: 'af_list_agent_actions',
    tool: afListAgentActionsTool,
    args: { limit: 5 },
  },
  {
    label: 'af_list_api_keys',
    tool: afListApiKeysTool,
    args: {},
  },
  {
    label: 'af_list_projects',
    tool: afListProjectsTool,
    args: {},
    assert: (r) => {
      const v = r as { total: number };
      if (v.total < 1) throw new Error('expected at least 1 project');
    },
  },
  {
    label: 'af_list_insights',
    tool: afListInsightsTool,
    args: {},
  },
  {
    label: 'af_list_metrics (catalogue)',
    tool: afListMetricsTool,
    args: {},
    assert: (r) => {
      const v = r as { metrics: unknown[]; dimensions: unknown[] };
      if (!Array.isArray(v.metrics) || v.metrics.length < 5)
        throw new Error('expected >=5 metrics in catalogue');
    },
  },
  {
    label: 'af_query_metric (sends, no dims, 30d)',
    tool: afQueryMetricTool,
    args: { metric: 'sends', range: '30d' },
  },
  {
    label: 'af_query_metric (opened by trigger_rule, 30d)',
    tool: afQueryMetricTool,
    args: { metric: 'opened', dimensions: ['trigger_rule'], range: '30d' },
  },
  {
    label: 'af_query_metric (ai_cost_micro_usd by model, mtd)',
    tool: afQueryMetricTool,
    args: { metric: 'ai_cost_micro_usd', dimensions: ['model'], range: 'mtd' },
  },
  {
    label: 'af_query_metric (sends by week, 90d)',
    tool: afQueryMetricTool,
    args: { metric: 'sends', dimensions: ['week'], range: '90d' },
  },
  {
    label: 'af_query_metric (delivered + bounced filter=welcome, 30d)',
    tool: afQueryMetricTool,
    args: {
      metric: 'delivered',
      range: '30d',
      filters: { trigger_rule: 'welcome' },
    },
  },
];

// Pretty-print result, truncated.
function preview(v: unknown): string {
  const str = JSON.stringify(v, null, 2);
  return str.length > 600 ? str.slice(0, 600) + '\n…[truncated]' : str;
}

async function main(): Promise<void> {
  let passed = 0;
  let failed = 0;
  const failures: Array<{ label: string; err: string }> = [];

  for (const tc of cases) {
    process.stdout.write(`▶ ${tc.label}…\n`);
    try {
      const result = await tc.tool.handler(tc.args, ctx);
      if (tc.assert) tc.assert(result);
      console.log(preview(result));
      console.log('✓ pass\n');
      passed++;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.log(`✗ FAIL: ${msg}\n`);
      failures.push({ label: tc.label, err: msg });
      failed++;
    }
  }

  console.log(`\n────────────\n${passed} passed, ${failed} failed of ${cases.length}`);
  if (failures.length > 0) {
    console.log('\nFailures:');
    for (const f of failures) {
      console.log(`  - ${f.label}: ${f.err}`);
    }
  }

  await prisma.$disconnect();
  process.exitCode = failed > 0 ? 1 : 0;
}

main().catch((err) => {
  console.error('test-chat-tools crashed:', err);
  process.exitCode = 1;
  void prisma.$disconnect();
});
