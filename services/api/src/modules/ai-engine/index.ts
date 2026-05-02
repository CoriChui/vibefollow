/**
 * Public surface of the ai-engine module.
 * Import from here in other modules — do NOT import from internal sub-paths.
 */

export { AiEngineModule } from './ai-engine.module.js';
export { AnthropicProvider } from './anthropic.provider.js';
export { DraftOrchestrator } from './draft-orchestrator.service.js';
export type {
  DraftOrchestratorResult,
  DraftPersistedResult,
  DraftSkippedResult,
  DraftRejectedResult,
  DraftOrchestratorInput,
} from './draft-orchestrator.service.js';
export { ClaudeDraftService } from './claude-draft.service.js';
export type { DraftGenInput, DraftGenResult } from './claude-draft.service.js';

// Re-export the contract interface from trigger-engine so feature 07 can type-check
// against it without importing from trigger-engine internals.
export type { DraftOrchestrator as DraftOrchestratorContract } from './trigger-engine/trigger-rules.processor.js';
