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
