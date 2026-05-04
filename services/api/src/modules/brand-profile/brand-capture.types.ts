/**
 * Shared constants and types for the Brand-Capture BullMQ queue.
 *
 * Lives in its own file so both `brand-profile.service.ts` (the producer that
 * enqueues jobs) and `brand-capture.processor.ts` (the consumer worker) can
 * import without creating a circular dependency between service and processor.
 */

export const BRAND_CAPTURE_JOB_NAME = 'brand-capture';

export interface BrandCaptureJobPayload {
  projectId: string;
  url: string;
  triggeredBy: 'auto' | 'manual' | 'chat';
  founderId: string;
}
