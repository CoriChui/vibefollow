/**
 * Public surface of the brand-profile module.
 * Import from here in other modules — do NOT import from internal sub-paths.
 */
export { BrandProfileModule } from './brand-profile.module.js';
export { BrandProfileService } from './brand-profile.service.js';
export { BrandCaptureProcessor } from './brand-capture.processor.js';
export type { BrandCaptureJobPayload } from './brand-capture.processor.js';
export type { DomExtractorResult } from './dom-extractor.js';
export type { VisionResult } from './vision-pass.js';
export type { VoiceResult } from './voice-pass.js';
export { CostTracker, BrandCaptureBudgetExceeded } from './cost-tracker.js';
export type { BackfillResult } from './backfill.js';
