/**
 * MetricsCatalogueService — semantic-layer-style metrics access for the
 * chat agent. Exposes a curated catalogue of metrics × dimensions × ranges
 * and an executor that produces (dimension-value → metric) rows over a
 * date range.
 *
 * Why a catalogue instead of N single-purpose analytics tools:
 *   - Single zod-validated entry point: the LLM picks metric + dimensions
 *     from a finite list, so it cannot hallucinate a column or a join.
 *   - One tool answers "open rate by trigger_rule by week for the last 30
 *     days" without us pre-building a dedicated endpoint. Replaces the
 *     combinatorial explosion of `af_get_open_rate_by_rule_by_week` etc.
 *   - Token-efficient: the agent sees one tool description plus the
 *     catalogue once; it does not need a description per metric.
 *
 * Backing data:
 *   email_send_logs (joined to drafts via draft_id) — every send +
 *   delivery / open / click / bounce / complaint outcome.
 *   replies — inbound replies (count for reply_rate).
 *
 * What this v1 does NOT cover:
 *   - audience_id dimension (audience predicates need composing first).
 *   - conversion_rate dimension breakouts (only top-level for now).
 *   - per-cluster aggregation.
 *
 * Both list of metrics and the query handler are pure functions of the
 * catalogue below. Adding a metric / dimension is one line + a SQL
 * fragment in the maps.
 */

import { Injectable, BadRequestException } from '@nestjs/common';
import { DateTime } from 'luxon';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';

// ── Catalogue ────────────────────────────────────────────────────────────────
//
// Each metric is a SQL aggregate expression over email_send_logs (alias `e`)
// joined to drafts (alias `d`). Rates are computed in JS after the aggregate
// counts come back — keeps the SQL portable + lets the agent recover the
// numerator + denominator for free.

export const METRICS = {
  sends: { label: 'Total sends', kind: 'count' as const, sqlExpr: 'COUNT(*)' },
  delivered: {
    label: 'Delivered (incl. opened/clicked)',
    kind: 'count' as const,
    sqlExpr: "COUNT(*) FILTER (WHERE e.status IN ('delivered','opened','clicked'))",
  },
  opened: {
    label: 'Opened',
    kind: 'count' as const,
    sqlExpr: "COUNT(*) FILTER (WHERE e.status IN ('opened','clicked'))",
  },
  clicked: {
    label: 'Clicked',
    kind: 'count' as const,
    sqlExpr: "COUNT(*) FILTER (WHERE e.status = 'clicked')",
  },
  bounced: {
    label: 'Bounced',
    kind: 'count' as const,
    sqlExpr: "COUNT(*) FILTER (WHERE e.status = 'bounced')",
  },
  complained: {
    label: 'Complaint',
    kind: 'count' as const,
    sqlExpr: "COUNT(*) FILTER (WHERE e.status = 'complained')",
  },
  unique_recipients: {
    label: 'Unique recipients',
    kind: 'count' as const,
    sqlExpr: 'COUNT(DISTINCT e.tracked_user_id)',
  },
  ai_cost_micro_usd: {
    label: 'AI cost (micro-USD)',
    kind: 'sum' as const,
    sqlExpr: 'COALESCE(SUM(d.llm_cost_micro_usd), 0)',
  },
  llm_input_tokens: {
    label: 'LLM input tokens',
    kind: 'sum' as const,
    sqlExpr: 'COALESCE(SUM(d.llm_input_tokens), 0)',
  },
  llm_output_tokens: {
    label: 'LLM output tokens',
    kind: 'sum' as const,
    sqlExpr: 'COALESCE(SUM(d.llm_output_tokens), 0)',
  },
} as const;

export type MetricKey = keyof typeof METRICS;

// Dimensions emit one SELECT + one GROUP BY clause each. The `alias`
// is what we expose in the response rows.
export const DIMENSIONS = {
  trigger_rule: { sqlExpr: 'd.trigger_rule::text', alias: 'trigger_rule' },
  generation_strategy: { sqlExpr: 'd.generation_strategy', alias: 'generation_strategy' },
  status: { sqlExpr: 'e.status::text', alias: 'status' },
  day: { sqlExpr: "DATE_TRUNC('day', e.sent_at)::date::text", alias: 'day' },
  week: { sqlExpr: "DATE_TRUNC('week', e.sent_at)::date::text", alias: 'week' },
  month: { sqlExpr: "TO_CHAR(e.sent_at, 'YYYY-MM')", alias: 'month' },
  model: { sqlExpr: 'd.llm_model', alias: 'model' },
} as const;

export type DimensionKey = keyof typeof DIMENSIONS;

export type RangeKey = '7d' | '30d' | '90d' | 'mtd' | 'all';

export interface CatalogueResponse {
  metrics: Array<{ key: string; label: string; kind: string }>;
  dimensions: Array<{ key: string; description: string }>;
  ranges: Array<{ key: string; description: string }>;
  filters: Array<{ key: string; description: string }>;
}

export interface QueryMetricInput {
  metric: MetricKey;
  dimensions?: DimensionKey[];
  range: RangeKey;
  filters?: {
    trigger_rule?: string;
    generation_strategy?: string;
    model?: string;
  };
}

export interface QueryMetricRow {
  // dimension values keyed by their alias, plus `value` as the metric.
  [dimensionAlias: string]: string | number;
}

@Injectable()
export class MetricsCatalogueService {
  constructor(private readonly prisma: PrismaService) {}

  listCatalogue(): CatalogueResponse {
    return {
      metrics: Object.entries(METRICS).map(([key, m]) => ({
        key,
        label: m.label,
        kind: m.kind,
      })),
      dimensions: [
        { key: 'trigger_rule', description: 'The trigger rule that produced the draft.' },
        {
          key: 'generation_strategy',
          description: 'cohort_with_opener | cohort_only | per_user_sonnet | per_user_haiku.',
        },
        {
          key: 'status',
          description: 'sent | delivered | opened | clicked | bounced | complained.',
        },
        { key: 'day', description: 'Daily bucket (UTC).' },
        { key: 'week', description: 'Weekly bucket starting Monday (UTC).' },
        { key: 'month', description: 'Calendar month (YYYY-MM).' },
        { key: 'model', description: 'Anthropic model id used to draft the message.' },
      ],
      ranges: [
        { key: '7d', description: 'Last 7 days.' },
        { key: '30d', description: 'Last 30 days.' },
        { key: '90d', description: 'Last 90 days.' },
        { key: 'mtd', description: 'Month-to-date in the project timezone.' },
        { key: 'all', description: 'All time.' },
      ],
      filters: [
        { key: 'trigger_rule', description: 'Restrict to one trigger rule slug (welcome, …).' },
        {
          key: 'generation_strategy',
          description: 'Restrict to one strategy value.',
        },
        { key: 'model', description: 'Restrict to one Anthropic model id.' },
      ],
    };
  }

  async query(
    projectId: string,
    input: QueryMetricInput,
  ): Promise<{
    metric: string;
    range: string;
    from: string;
    to: string;
    total: number;
    rows: QueryMetricRow[];
  }> {
    const metric = METRICS[input.metric];
    if (!metric) {
      throw new BadRequestException(`Unknown metric: ${input.metric}`);
    }

    const dimensions = (input.dimensions ?? []).map((d) => {
      const def = DIMENSIONS[d];
      if (!def) throw new BadRequestException(`Unknown dimension: ${d}`);
      return def;
    });

    const projectTz = 'UTC';
    const { from, to } = resolveRange(input.range, projectTz);

    // Compose the SELECT clause: dimension columns first, then the metric.
    const selectParts: string[] = dimensions.map((d) => `${d.sqlExpr} AS "${d.alias}"`);
    selectParts.push(`${metric.sqlExpr} AS value`);

    const whereClauses: string[] = [`e.project_id = $1::uuid`, `e.sent_at >= $2`, `e.sent_at < $3`];
    const params: unknown[] = [projectId, from, to];

    if (input.filters?.trigger_rule) {
      params.push(input.filters.trigger_rule);
      whereClauses.push(`d.trigger_rule::text = $${params.length}`);
    }
    if (input.filters?.generation_strategy) {
      params.push(input.filters.generation_strategy);
      whereClauses.push(`d.generation_strategy = $${params.length}`);
    }
    if (input.filters?.model) {
      params.push(input.filters.model);
      whereClauses.push(`d.llm_model = $${params.length}`);
    }

    const groupBy = dimensions.length
      ? `GROUP BY ${dimensions.map((_, i) => i + 1).join(', ')}`
      : '';
    const orderBy = dimensions.length
      ? `ORDER BY ${dimensions.map((_, i) => i + 1).join(', ')}`
      : '';

    // Drafts join is left outer so a send-log without an attached draft row
    // (legacy data) still counts toward send-count metrics — only metrics
    // that reference d.* will return NULL, which COALESCE handles.
    const sql = `
      SELECT ${selectParts.join(', ')}
      FROM email_send_logs e
      LEFT JOIN drafts d ON d.id = e.draft_id
      WHERE ${whereClauses.join(' AND ')}
      ${groupBy}
      ${orderBy}
      LIMIT 500
    `;

    const rows = await this.prisma.$queryRawUnsafe<QueryMetricRow[]>(sql, ...params);

    // Aggregate total across all rows for an at-a-glance number.
    const total = rows.reduce((acc, r) => acc + Number(r.value ?? 0), 0);

    // Normalise BigInt → Number for JSON safety (COUNT(*) returns BigInt in
    // Postgres + Prisma).
    const normalised = rows.map((r) => {
      const out: QueryMetricRow = {};
      for (const [k, v] of Object.entries(r)) {
        out[k] = typeof v === 'bigint' ? Number(v) : v;
      }
      return out;
    });

    return {
      metric: input.metric,
      range: input.range,
      from: from.toISOString(),
      to: to.toISOString(),
      total,
      rows: normalised,
    };
  }
}

function resolveRange(range: RangeKey, tz: string): { from: Date; to: Date } {
  const now = DateTime.utc();
  switch (range) {
    case '7d':
      return { from: now.minus({ days: 7 }).toJSDate(), to: now.toJSDate() };
    case '30d':
      return { from: now.minus({ days: 30 }).toJSDate(), to: now.toJSDate() };
    case '90d':
      return { from: now.minus({ days: 90 }).toJSDate(), to: now.toJSDate() };
    case 'mtd': {
      const local = now.setZone(tz);
      return { from: local.startOf('month').toUTC().toJSDate(), to: now.toJSDate() };
    }
    case 'all':
      return { from: new Date(0), to: now.toJSDate() };
  }
}

// Re-export Prisma helper so callers can type a raw-query bind correctly
// if they need to pass JsonValue / Decimal. Currently unused but kept for
// API symmetry with other services.
export type _PrismaJsonValue = Prisma.JsonValue;
