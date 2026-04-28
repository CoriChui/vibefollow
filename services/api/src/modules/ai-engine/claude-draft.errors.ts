/**
 * Structured errors for the Claude draft generation pipeline.
 *
 * Using a discriminated `code` field lets downstream consumers (orchestrator,
 * TriggerRuleRun writer, telemetry) react to specific failure modes without
 * instanceof branching on generic Error.
 */

export type DraftGenerationErrorCode = 'INVALID_JSON' | 'SCHEMA_MISMATCH' | 'API_ERROR';

export interface DraftGenerationErrorOptions {
  code: DraftGenerationErrorCode;
  cause?: unknown;
}

export class DraftGenerationError extends Error {
  readonly code: DraftGenerationErrorCode;

  constructor(options: DraftGenerationErrorOptions) {
    const causeMessage = options.cause instanceof Error ? `: ${options.cause.message}` : '';
    super(`Draft generation failed [${options.code}]${causeMessage}`);
    this.name = 'DraftGenerationError';
    this.code = options.code;

    // Preserve the original cause for stack-trace chaining (Node 16.9+).
    if (options.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}
