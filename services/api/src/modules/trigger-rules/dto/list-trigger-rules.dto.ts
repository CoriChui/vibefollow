/**
 * TriggerRuleListItemDto
 *
 * Shape returned by GET /api/projects/:projectId/trigger-rules.
 * Each item includes a cloneHistory array of rules that were cloned from this one.
 */

export interface CloneHistoryItemDto {
  id: string;
  name: string;
  kind: string;
  enabled: boolean;
  priority: number;
  createdAt: string;
}

export interface TriggerRuleListItemDto {
  id: string;
  kind: string;
  name: string;
  enabled: boolean;
  priority: number;
  predicateJson: Record<string, unknown>;
  audienceSize: number | null;
  lastDryRunAt: string | null;
  lastDryRunCount: number | null;
  templateId: string | null;
  cloneOfRuleId: string | null;
  createdAt: string;
  updatedAt: string;
  /** Rules that were cloned from this one. */
  cloneHistory: CloneHistoryItemDto[];
}
