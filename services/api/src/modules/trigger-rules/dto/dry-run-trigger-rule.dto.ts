/**
 * DryRunResultDto
 *
 * Response shape for POST /api/projects/:projectId/trigger-rules/:ruleId/dry-run.
 */

export interface DryRunResultDto {
  audienceSize: number;
  more: boolean;
  took_ms: number;
}
