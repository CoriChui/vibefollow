/**
 * Word-count helper for email body validation.
 *
 * The canonical implementation lives in @ai-revenue-manager/shared
 * (packages/shared/src/schemas/llm-draft.ts). This file re-exports it so that
 * code within the ai-engine validators directory can import from a local path
 * without reaching across package boundaries unnecessarily.
 *
 * Single source of truth: the shared implementation. Any changes to word-count
 * logic must be made there, not here.
 */
export { bodyTextWordCount } from '@ai-revenue-manager/shared';
