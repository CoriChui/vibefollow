/**
 * Public surface of the templates module.
 * Import from here in other modules — do NOT import from internal sub-paths.
 *
 * v2 component pipeline (the only pipeline): Composition + ComponentComposerService
 * + ComponentDataGenerator + ComponentPatchService.
 */

export { TemplatesModule } from './templates.module.js';
export { TemplateCompileError } from './template-compile-error.js';
export { TemplateBudgetExceeded } from './template-budget-exceeded.js';
export { TemplateGeneratorService } from './template-generator.service.js';
export { TemplateRendererService } from './template-renderer.service.js';
export { TemplatesService } from './templates.service.js';
export {
  TemplatePregenerateProcessor,
  TEMPLATE_PREGENERATE_JOB_NAME,
} from './template-pregenerate.processor.js';
export type { TemplatePregenerateJobPayload } from './template-pregenerate.processor.js';

export { tokensFromBrandProfile } from './vibe-translations.js';
export type { DesignTokens } from './vibe-translations.js';

// Component model surface
export { ComponentComposerService, composeMjml } from './components/mjml-composer.service.js';
export type { FooterData, ComponentRenderResult } from './components/mjml-composer.service.js';
export { ComponentDataGenerator } from './components/component-data-generator.service.js';
export { ComponentPatchService } from './components/component-patch.service.js';
export type {
  PatchResult,
  PreviewResult,
  SlotPatch,
  AddComponentSpec,
} from './components/component-patch.service.js';
export {
  validateComposition,
  VIBE_REGISTRY,
  canonicalOrderForVibe,
  allowedTypesForVibe,
} from './components/registry.js';
export type {
  ValidationError,
  ValidationErrorCode,
  ValidationResult,
} from './components/registry.js';
export { legacyToComposition, vibeFromLegacy } from './components/legacy-to-composition.js';
export type {
  Component,
  ComponentType,
  ComponentStyleOverrides,
  Composition,
  Vibe,
} from './components/types.js';
