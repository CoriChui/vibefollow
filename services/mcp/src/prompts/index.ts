/**
 * MCP prompt definitions.
 *
 * These prompts instruct the LLM to read af:// resources and then act on them.
 * Render functions return MCP-wire-format message arrays.
 */

import type { PromptDefinition } from '@ai-revenue-manager/mcp-tools';
import { MissingPromptArgError } from '@ai-revenue-manager/mcp-tools';

/** Validate required args and throw MissingPromptArgError if any are absent. */
function requireArgs(promptName: string, args: Record<string, string>, required: string[]): void {
  const missing = required.filter((k) => !(k in args) || args[k] === undefined);
  if (missing.length > 0) {
    throw new MissingPromptArgError(promptName, missing);
  }
}

export const afSummarizeMyWeekPrompt: PromptDefinition = {
  name: 'af_summarize_my_week',
  description:
    'Summarize email performance and user activity for the past N weeks. ' +
    'Reads the weekly metrics resource for the project and returns a structured summary.',
  arguments: [
    { name: 'projectId', description: 'The project UUID to summarize', required: true },
    {
      name: 'weeks',
      description: 'Number of weeks to include (1, 2, or 4)',
      required: false,
    },
  ],
  render(args) {
    requireArgs('af_summarize_my_week', args, ['projectId']);
    const { projectId, weeks } = args;
    const weeksLabel = weeks ? `${weeks} week(s)` : '1 week';
    return [
      {
        role: 'user' as const,
        content:
          `Please read the resource \`af://project/${projectId}/metrics/weekly\` ` +
          `and provide a concise summary of email delivery performance, draft activity, ` +
          `and reply counts for the past ${weeksLabel}. ` +
          `Highlight any notable trends or anomalies.`,
      },
    ];
  },
};

export const afAuditUserLifecyclePrompt: PromptDefinition = {
  name: 'af_audit_user_lifecycle',
  description:
    'Audit the lifecycle stage and recent activity for a specific user in a project. ' +
    'Reads the user profile resource and the project detail to cross-check trigger eligibility.',
  arguments: [
    { name: 'projectId', description: 'The project UUID', required: true },
    { name: 'userId', description: 'The internal user UUID to audit', required: true },
  ],
  render(args) {
    requireArgs('af_audit_user_lifecycle', args, ['projectId', 'userId']);
    const { projectId, userId } = args;
    return [
      {
        role: 'user' as const,
        content:
          `Please audit the lifecycle stage for user \`${userId}\` in project \`${projectId}\`. ` +
          `Read the following resources:\n` +
          `1. \`af://user/${userId}/profile\` — user profile and recent events\n` +
          `2. \`af://project/${projectId}\` — project configuration\n\n` +
          `Based on this data, determine whether the user is in the correct lifecycle stage, ` +
          `identify any trigger rules that should fire next, and flag any inconsistencies.`,
      },
    ];
  },
};

export const prompts: readonly PromptDefinition[] = [
  afSummarizeMyWeekPrompt,
  afAuditUserLifecyclePrompt,
] as const;
