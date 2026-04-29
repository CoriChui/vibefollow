/**
 * DkimPollProcessor — BullMQ worker for the dkim-poll queue.
 *
 * Each job carries { domainId: string, attempt: number, consecutive4xx?: number }.
 * On each run:
 *   1. Load the Domain row; exit early if already verified or failed.
 *   2. Call PostmarkDomainsClient.verifyDkim() to trigger a Postmark re-check.
 *   3. Fetch fresh state via getDomain().
 *   4. If DKIM is now verified → call EmailDomainService.flipToVerified().
 *   5. Else if attempt < MAX_ATTEMPTS → re-enqueue with 30s ± 5s jitter delay.
 *   6. Else → call EmailDomainService.markVerificationFailed().
 *
 * Exponential backoff after 3 consecutive 4xx errors:
 *   tracked via `consecutive4xx` in job data; on 3rd consecutive 4xx the delay doubles;
 *   resets to 0 on a successful Postmark API call.
 *
 * MAX_ATTEMPTS = 720: at 30s/attempt ≈ 6 hours of polling.
 */

import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { InjectQueue } from '@nestjs/bullmq';
import { Job, Queue } from 'bullmq';
import type { Domain } from '@prisma/client';
import { PostmarkDomainsClient } from './clients/postmark-domains.client.js';
import { PostmarkClientError } from './clients/postmark-error.js';
import { EmailDomainService } from './email-domain.service.js';
import { DKIM_POLL_QUEUE_NAME, DKIM_POLL_JOB_NAME } from './dkim-poll.constants.js';

const MAX_ATTEMPTS = 720;
const BASE_DELAY_MS = 30_000;
const JITTER_MS = 5_000;
const CONSECUTIVE_4XX_BACKOFF_THRESHOLD = 3;

export interface DkimPollJobData {
  domainId: string;
  attempt: number;
  /** Tracks consecutive 4xx errors for exponential backoff. */
  consecutive4xx?: number;
}

@Processor(DKIM_POLL_QUEUE_NAME, { concurrency: 5 })
export class DkimPollProcessor extends WorkerHost {
  private readonly logger = new Logger(DkimPollProcessor.name);

  constructor(
    private readonly emailDomainService: EmailDomainService,
    private readonly postmarkDomains: PostmarkDomainsClient,
    @InjectQueue(DKIM_POLL_QUEUE_NAME) private readonly dkimPollQueue: Queue,
  ) {
    super();
  }

  async process(job: Job<DkimPollJobData>): Promise<void> {
    if (job.name !== DKIM_POLL_JOB_NAME) {
      this.logger.warn({ jobName: job.name }, 'Unknown dkim-poll job type — discarding');
      return;
    }

    const { domainId, attempt } = job.data;
    const consecutive4xx = job.data.consecutive4xx ?? 0;

    this.logger.log({ domainId, attempt }, 'dkim-poll tick');

    // Step 1: Load domain row — bail if not found or already terminal.
    const domainRow: Domain | null = await this.emailDomainService.getDomainById(domainId);
    if (!domainRow) {
      this.logger.warn({ domainId }, 'dkim-poll: domain not found — discarding job');
      return;
    }

    if (domainRow.dkimVerified) {
      this.logger.log({ domainId }, 'dkim-poll: domain already verified — discarding job');
      return;
    }

    if (domainRow.status === 'verification_failed') {
      this.logger.log(
        { domainId },
        'dkim-poll: domain already in verification_failed — discarding job',
      );
      return;
    }

    if (!domainRow.postmarkDomainId) {
      this.logger.warn({ domainId }, 'dkim-poll: postmarkDomainId missing — discarding job');
      return;
    }

    const pmDomainId = Number(domainRow.postmarkDomainId);

    // Step 2: Trigger Postmark DKIM re-check; track consecutive 4xx errors.
    let newConsecutive4xx = consecutive4xx;
    try {
      await this.postmarkDomains.verifyDkim(pmDomainId);
      newConsecutive4xx = 0; // reset on success
    } catch (err) {
      if (err instanceof PostmarkClientError) {
        newConsecutive4xx++;
        this.logger.warn(
          { domainId, attempt, statusCode: err.statusCode, consecutive4xx: newConsecutive4xx },
          'dkim-poll: Postmark 4xx on verifyDkim',
        );
      } else {
        // Non-4xx error: log but continue to fetch fresh state + re-enqueue normally.
        this.logger.warn({ domainId, attempt, err }, 'dkim-poll: verifyDkim threw non-4xx error');
      }
    }

    // Step 3: Fetch fresh domain state.
    let dkimVerified = false;
    try {
      const freshState = await this.postmarkDomains.getDomain(pmDomainId);
      dkimVerified = freshState.dkimVerified;
    } catch (err) {
      this.logger.warn({ domainId, attempt, err }, 'dkim-poll: getDomain threw — will re-enqueue');
    }

    // Step 4: DKIM verified — flip to verified and exit.
    if (dkimVerified) {
      this.logger.log({ domainId, attempt }, 'dkim-poll: DKIM verified — flipping to verified');
      await this.emailDomainService.flipToVerified(domainId);
      return;
    }

    // Step 5/6: Not verified yet — check attempt cap.
    if (attempt >= MAX_ATTEMPTS) {
      this.logger.warn({ domainId, attempt }, 'dkim-poll: MAX_ATTEMPTS reached — marking failed');
      await this.emailDomainService.markVerificationFailed(domainId);
      return;
    }

    // Re-enqueue with jitter. Apply delay doubling after 3 consecutive 4xx errors.
    const jitter = Math.floor(Math.random() * JITTER_MS * 2) - JITTER_MS; // ±5000 ms
    let delay = BASE_DELAY_MS + jitter;
    if (newConsecutive4xx >= CONSECUTIVE_4XX_BACKOFF_THRESHOLD) {
      delay = delay * 2;
      this.logger.warn(
        { domainId, attempt, consecutive4xx: newConsecutive4xx, delay },
        'dkim-poll: applying 4xx exponential backoff',
      );
    }

    await this.dkimPollQueue.add(
      DKIM_POLL_JOB_NAME,
      { domainId, attempt: attempt + 1, consecutive4xx: newConsecutive4xx },
      { delay },
    );

    this.logger.log(
      { domainId, nextAttempt: attempt + 1, delay },
      'dkim-poll: re-enqueued for next check',
    );
  }
}
