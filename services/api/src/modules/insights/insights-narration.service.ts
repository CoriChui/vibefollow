/**
 * InsightsNarrationService — generates AI-narrated dashboard
 * insights from a grounded project snapshot.
 *
 * Workflow:
 *   1. ProjectSnapshotCollector produces the structured payload.
 *   2. We pack it into a single user-message + a tight system prompt
 *      that forbids unsupported claims.
 *   3. Claude Haiku is forced to call the `propose_insights` tool;
 *      the tool's JSON schema constrains the output shape.
 *   4. We validate each returned insight and persist them to the
 *      `generated_insights` table with a 90-min `expires_at`.
 *
 * The narration runs on Haiku for cost — full snapshot ≈ 8K input
 * tokens, output ≈ 1.5K tokens. At Haiku rates this is well under
 * $0.01/account/hour.
 */

import { Inject, Injectable, Logger } from '@nestjs/common';
import type Anthropic from '@anthropic-ai/sdk';
import { DateTime } from 'luxon';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { ANTHROPIC_CLIENT } from '../ai-engine/anthropic.provider.js';
import { ProjectSnapshotCollector, type ProjectSnapshot } from './project-snapshot.collector.js';

const NARRATION_MODEL = 'claude-haiku-4-5-20251001';
const MAX_INSIGHTS_PER_RUN = 5;
const TTL_MINUTES = 90;
const MAX_TOKENS = 2000;

const SYSTEM_PROMPT = `You are the founder's AI revenue manager. You watch a SaaS lifecycle email pipeline and surface the most useful observations the founder should know right now.

Rules — these are non-negotiable:
1. Make claims ONLY about facts present in the snapshot below. Never invent numbers, names, dates, or trends.
2. Each insight must be a single useful sentence (≤ 1 sentence in title, ≤ 2 sentences in body). No marketing copy.
3. Skip categories where the snapshot is empty or zero — silence is fine.
4. Prefer MOMENTUM and TRENDS ("reply rate climbing", "first positive reply") over static counters.
5. If everything looks calm and there is nothing interesting, return an empty insights array.
6. NEVER duplicate deterministic insights the dashboard already shows (DKIM blocking, drafts bouncing with provider rejections, enabled rules matching nobody) — those are handled elsewhere.

Severity:
- "urgent" — the founder must act in the next 24h (deliverability, billing, hard failures)
- "recommendation" — worth doing in the next week (loosen rules, set up an audience)
- "observation" — interesting but no action required (milestones, trends)

Each insight gets a short kebab-case "kind" slug describing the category (e.g. "reply_tone_positive_trend", "first_positive_reply_milestone", "audience_dormant_growing").

You must call the propose_insights tool with up to ${MAX_INSIGHTS_PER_RUN} items. Return fewer if the snapshot doesn't warrant more.`;

const TOOL: Anthropic.Tool = {
  name: 'propose_insights',
  description:
    'Return between 0 and 5 grounded insights based on the snapshot. Each insight references specific facts from the snapshot.',
  input_schema: {
    type: 'object',
    properties: {
      insights: {
        type: 'array',
        maxItems: MAX_INSIGHTS_PER_RUN,
        items: {
          type: 'object',
          required: ['kind', 'severity', 'title', 'body'],
          properties: {
            kind: {
              type: 'string',
              maxLength: 64,
              description: 'kebab-case slug for the insight category',
            },
            severity: {
              type: 'string',
              enum: ['urgent', 'recommendation', 'observation'],
            },
            title: {
              type: 'string',
              maxLength: 160,
              description: 'One useful sentence — what the founder should know.',
            },
            body: {
              type: 'string',
              maxLength: 400,
              description: '1–2 sentences expanding the title with grounded facts.',
            },
            action: {
              type: 'object',
              description: 'Optional. Routes the founder to the relevant surface.',
              required: ['label', 'route'],
              properties: {
                label: { type: 'string', maxLength: 32 },
                route: {
                  type: 'string',
                  description:
                    'Dashboard route to send the founder to. Must be one of: /projects/queue, /projects/replies, /projects/users, /projects/settings, /onboarding/email-domain.',
                  enum: [
                    '/projects/queue',
                    '/projects/replies',
                    '/projects/users',
                    '/projects/settings',
                    '/onboarding/email-domain',
                  ],
                },
              },
            },
          },
        },
      },
    },
    required: ['insights'],
  },
};

interface NarratedInsight {
  kind: string;
  severity: 'urgent' | 'recommendation' | 'observation';
  title: string;
  body: string;
  action?: { label: string; route: string };
}

@Injectable()
export class InsightsNarrationService {
  private readonly logger = new Logger(InsightsNarrationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly collector: ProjectSnapshotCollector,
    @Inject(ANTHROPIC_CLIENT) private readonly anthropic: Anthropic,
  ) {}

  /** Refresh the project's AI-narrated insights. Replaces the prior
   *  batch — old rows for this project are deleted then the new ones
   *  inserted in the same transaction. */
  async refreshForProject(projectId: string): Promise<{ count: number }> {
    const snapshot = await this.collector.collect(projectId);
    const insights = await this.narrate(snapshot);

    const expiresAt = DateTime.utc().plus({ minutes: TTL_MINUTES }).toJSDate();
    await this.prisma.$transaction([
      this.prisma.generatedInsight.deleteMany({ where: { projectId } }),
      this.prisma.generatedInsight.createMany({
        data: insights.map((i) => ({
          projectId,
          kind: i.kind,
          severity: i.severity,
          title: i.title,
          body: i.body,
          actionJson: i.action ? (i.action as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
          expiresAt,
        })),
      }),
    ]);

    this.logger.log({ projectId, count: insights.length }, 'insights narration refreshed');
    return { count: insights.length };
  }

  private async narrate(snapshot: ProjectSnapshot): Promise<NarratedInsight[]> {
    const userMessage = `Snapshot (JSON):\n${JSON.stringify(snapshot, null, 2)}\n\nCall propose_insights with the most useful observations.`;
    const response = await this.anthropic.messages.create({
      model: NARRATION_MODEL,
      max_tokens: MAX_TOKENS,
      system: SYSTEM_PROMPT,
      tools: [TOOL],
      tool_choice: { type: 'tool', name: 'propose_insights' },
      messages: [{ role: 'user', content: userMessage }],
    });

    const toolBlock = response.content.find(
      (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use' && b.name === 'propose_insights',
    );
    if (!toolBlock) {
      this.logger.warn(
        { projectId: snapshot.project.id },
        'narration model returned no tool_use block; falling back to empty insights',
      );
      return [];
    }

    const input = toolBlock.input as { insights?: unknown };
    if (!Array.isArray(input.insights)) return [];

    const validated: NarratedInsight[] = [];
    for (const raw of input.insights) {
      if (!isValidInsight(raw)) continue;
      validated.push(raw);
    }
    return validated;
  }
}

function isValidInsight(raw: unknown): raw is NarratedInsight {
  if (!raw || typeof raw !== 'object') return false;
  const r = raw as Record<string, unknown>;
  if (typeof r.kind !== 'string' || r.kind.length === 0 || r.kind.length > 64) return false;
  if (r.severity !== 'urgent' && r.severity !== 'recommendation' && r.severity !== 'observation') {
    return false;
  }
  if (typeof r.title !== 'string' || r.title.length === 0 || r.title.length > 160) return false;
  if (typeof r.body !== 'string' || r.body.length === 0 || r.body.length > 400) return false;
  if (r.action !== undefined) {
    if (!r.action || typeof r.action !== 'object') return false;
    const a = r.action as Record<string, unknown>;
    if (typeof a.label !== 'string' || typeof a.route !== 'string') return false;
  }
  return true;
}
