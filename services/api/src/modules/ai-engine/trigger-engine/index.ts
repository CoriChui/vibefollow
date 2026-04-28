/**
 * Trigger-engine barrel.
 *
 * Exports providers and types for use by the ai-engine.module.ts (created by
 * the ai-engine-module-and-orchestrator task). Do NOT register these in any
 * NestJS module here — registration is the orchestrator task's responsibility.
 */

export { TriggerRulesScheduler } from './trigger-rules.scheduler.js';
export { TriggerRulesProcessor } from './trigger-rules.processor.js';
export type { DraftOrchestrator } from './trigger-rules.processor.js';
export { TriggerEvaluator } from './trigger.evaluator.js';
export type { EvaluatorSurvivor } from './trigger.evaluator.js';
export { doNotSendGate } from './do-not-send.gate.js';
export type { DoNotSendResult, TrackedUserSnapshot, SettingSnapshot } from './do-not-send.gate.js';
export { frequencyPresetGate } from './frequency-preset.gate.js';
export type {
  FrequencyPresetGateInput,
  FrequencyPresetGateResult,
} from './frequency-preset.gate.js';
export {
  TRIGGER_RULES_JOB_NAME,
  AI_ENGINE_DRAFT_ORCHESTRATOR,
} from './trigger-engine.constants.js';
export { TRIGGER_RULES } from './rules/index.js';
