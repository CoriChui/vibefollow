import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';

/**
 * BrandProfileService — orchestrates the three-source brand profile capture pipeline.
 *
 * Three sources (task 2 will implement):
 *   1. DOM extract  — extractDomTokens() from dom-extractor.ts
 *   2. Vision pass  — claude-haiku-4-5 with hero image (vision-pass.ts)
 *   3. Voice pass   — claude-haiku-4-5 over headline/CTA copy (voice-pass.ts)
 *
 * Task 1 scaffolds the service with stub methods; task 2 fills them in.
 */
@Injectable()
export class BrandProfileService {
  private readonly logger = new Logger(BrandProfileService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Capture brand profile for a project.
   * Runs DOM extract → vision pass → voice pass, then persists a new BrandProfile row
   * with capturedVersion = max(existing) + 1 (never overwrites).
   *
   * Task 2 implements the full orchestration.
   */
  capture(
    _projectId: string,
    _url: string,
    _opts: { triggeredBy: 'auto' | 'manual' | 'chat' },
  ): Promise<never> {
    return Promise.reject(new Error('not implemented'));
  }

  /**
   * Returns the most-recent (active) BrandProfile for a project.
   * Resolved by ORDER BY capturedVersion DESC LIMIT 1.
   *
   * Task 2 implements the query.
   */
  findActive(_projectId: string): Promise<never> {
    return Promise.reject(new Error('not implemented'));
  }

  /**
   * Idempotently enqueues Brand-Capture jobs for all projects that have no
   * existing BrandProfile row. Rate-limited to 1 enqueue/sec.
   *
   * Task 3 implements the backfill logic.
   */
  backfillAll(): Promise<never> {
    return Promise.reject(new Error('not implemented'));
  }
}
