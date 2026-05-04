/**
 * Public surface of the chat module.
 * Import from here in other modules — do NOT import from internal sub-paths.
 */
export { ChatModule } from './chat.module.js';
export { ChatOrchestrator } from './chat.orchestrator.js';
export { ChatSessionService } from './chat.session.service.js';
export { ChatToolRegistry } from './chat.tool-registry.js';
export type { ChatOrchestratorInput, ChatOrchestratorResult } from './chat.types.js';
export { afProposeTemplatePatchTool } from './tools/af-propose-template-patch.tool.js';
export { afApplyTemplatePatchTool } from './tools/af-apply-template-patch.tool.js';
export { afRevertTemplateToVersionTool } from './tools/af-revert-template-to-version.tool.js';
