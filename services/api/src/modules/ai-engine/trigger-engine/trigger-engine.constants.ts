/**
 * Shared constants for the trigger-rules engine.
 */

/** Stable BullMQ job name for the hourly trigger-rules repeatable job. */
export const TRIGGER_RULES_JOB_NAME = 'trigger-rules-hourly';

/**
 * Injection token for the DraftOrchestrator.
 * The orchestrator task (ai-engine-module-and-orchestrator) will provide
 * the concrete implementation; this token enables the TriggerEvaluator to
 * depend on it without a circular NestJS module reference.
 */
export const AI_ENGINE_DRAFT_ORCHESTRATOR = Symbol('AI_ENGINE_DRAFT_ORCHESTRATOR');
