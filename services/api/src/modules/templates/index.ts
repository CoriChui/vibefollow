/**
 * Public surface of the templates module.
 * Import from here in other modules — do NOT import from internal sub-paths.
 */

export { TemplatesModule } from './templates.module.js';
export { MjmlCompilerService } from './mjml-compiler.service.js';
export type { SlotMap, CompileResult } from './mjml-compiler.service.js';
export { TemplateCompileError } from './template-compile-error.js';
export { tokensFromBrandProfile } from './vibe-translations.js';
export type { DesignTokens } from './vibe-translations.js';
export { SKELETON_SOURCES, VIBE_TO_SKELETONS } from './skeletons/skeleton-registry.js';
export type { SkeletonName } from './skeletons/skeleton-registry.js';
export { TemplateGeneratorService } from './template-generator.service.js';
export { SlotFillerService } from './slot-filler.service.js';
export type { Slots } from './slot-filler.service.js';
export { TemplateBudgetExceeded } from './template-budget-exceeded.js';
export {
  TemplatePregenerateProcessor,
  TEMPLATE_PREGENERATE_JOB_NAME,
} from './template-pregenerate.processor.js';
export type { TemplatePregenerateJobPayload } from './template-pregenerate.processor.js';
export { translateVibe } from './vibe-translator.js';
export type { TemplatePatch, TranslationResult, SlotMutation } from './vibe-translator.js';
export { TemplatePatchService } from './template-patch.service.js';
export type {
  ProposeResult,
  NeedsClarificationResult,
  ApplyResult,
} from './template-patch.service.js';
