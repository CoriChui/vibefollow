import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { DateTime } from 'luxon';
import { QueueName } from '../../queues/queue-names.js';
import { PrismaService } from '../../database/prisma.service.js';
import { PAST_DUE_SWEEP_JOB_NAME } from './past-due-sweep.scheduler.js';

/** Days a subscription can sit in past_due before we auto-drop to trial. */
export const PAST_DUE_GRACE_DAYS = 7;

/**
 * PastDueSweepProcessor — drops founders whose subscription has been
 * past_due for >= 7 days to the trial plan. Runs daily.
 *
 * Why we don't wait for Stripe:
 *   Stripe's smart-retry schedule retries 3 times over ~3 weeks before
 *   firing customer.subscription.deleted. During that window we'd keep
 *   nurturing the founder's users on what is effectively a deadbeat
 *   account. 7 days is enough runway for a real card-update via the
 *   portal, short enough to stop the COGS bleed.
 *
 * What we don't do here:
 *   - We don't cancel the Stripe subscription. Stripe owns the retry
 *     schedule and final delete. We only flip OUR founder.plan to trial
 *     + planExpiresAt = now so the trigger-rules cron stops generating
 *     drafts for them (REQ-024 trial expiry gate).
 *   - We don't send a downgrade email from this processor — the existing
 *     past_due banner on /projects/billing handles the in-app surface.
 *     Notification emails can layer on later if needed.
 */
@Processor(QueueName.PastDueSweep, { concurrency: 1 })
export class PastDueSweepProcessor extends WorkerHost {
  private readonly logger = new Logger(PastDueSweepProcessor.name);

  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async process(job: Job): Promise<{ scanned: number; downgraded: number }> {
    if (job.name !== PAST_DUE_SWEEP_JOB_NAME) {
      this.logger.warn({ jobName: job.name }, 'Unknown job — discarding');
      return { scanned: 0, downgraded: 0 };
    }

    const cutoff = DateTime.utc().minus({ days: PAST_DUE_GRACE_DAYS }).toJSDate();

    const stale = await this.prisma.subscription.findMany({
      where: {
        status: 'past_due',
        pastDueSince: { not: null, lte: cutoff },
      },
      select: {
        stripeSubscriptionId: true,
        founderId: true,
        pastDueSince: true,
      },
    });

    if (stale.length === 0) {
      this.logger.log({ cutoff }, 'past-due-sweep tick — no stale subs');
      return { scanned: 0, downgraded: 0 };
    }

    let downgraded = 0;
    for (const row of stale) {
      try {
        await this.prisma.founder.update({
          where: { id: row.founderId },
          // Drop to trial + set planExpiresAt to now so the trial-expiry
          // gate in trigger-rules.processor.ts immediately stops generating
          // drafts. The founder can re-subscribe through the portal anytime.
          data: { plan: 'trial', planExpiresAt: new Date() },
        });
        downgraded++;
        this.logger.warn(
          {
            founderId: row.founderId,
            stripeSubscriptionId: row.stripeSubscriptionId,
            pastDueSince: row.pastDueSince,
            graceDays: PAST_DUE_GRACE_DAYS,
          },
          'past-due-sweep: founder dropped to trial after grace period',
        );
      } catch (err) {
        this.logger.error(
          { err, founderId: row.founderId },
          'past-due-sweep: founder.update failed; continuing',
        );
      }
    }

    return { scanned: stale.length, downgraded };
  }
}
