/**
 * TemplateBudgetExceeded — thrown by CostTracker when the cumulative Anthropic
 * spend for a single preGenerateForProject call exceeds the $0.10 cap.
 */

export class TemplateBudgetExceeded extends Error {
  constructor(
    public readonly totalUsd: number,
    public readonly capUsd: number,
  ) {
    super(
      `Template pre-generation budget exceeded: $${totalUsd.toFixed(4)} > cap $${capUsd.toFixed(4)}`,
    );
    this.name = 'TemplateBudgetExceeded';
  }
}
