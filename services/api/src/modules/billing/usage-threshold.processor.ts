import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { DateTime } from 'luxon';
import { QueueName } from '../../queues/queue-names.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  UsageThresholdNotifierService,
  type UsageThreshold,
} from './usage-threshold-notifier.service.js';
import { USAGE_THRESHOLD_JOB_NAME } from './usage-threshold.scheduler.js';

/**
 * UsageThresholdProcessor — daily scan of every billing-eligible founder's
 * pooled monthly usage. For each founder, evaluates whether they've
 * crossed 80%, 100%, or 110% of their plan cap and sends the highest
 * unsent threshold email for the current calendar month.
 *
 * Skipped founders:
 *   - plan === 'trial' (no cap — but if planExpiresAt is in the past,
 *     they're still trial; the trial-expiry banner is a separate concern)
 *   - plan === 'enterprise' (infinite cap)
 *   - founders with no projects (no usage to evaluate)
 *   - founders whose subscription is `canceled` (let them downgrade
 *     gracefully without one more alert email)
 */
@Processor(QueueName.UsageThreshold, { concurrency: 1 })
export class UsageThresholdProcessor extends WorkerHost {
  private readonly logger = new Logger(UsageThresholdProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifier: UsageThresholdNotifierService,
  ) {
    super();
  }

  async process(
    job: Job,
  ): Promise<{ scanned: number; sent: number; thresholds: UsageThreshold[] }> {
    if (job.name !== USAGE_THRESHOLD_JOB_NAME) {
      this.logger.warn({ jobName: job.name }, 'Unknown job — discarding');
      return { scanned: 0, sent: 0, thresholds: [] };
    }

    const yearMonth = DateTime.utc().toFormat('yyyy-MM');

    // Pull all founders with a paid plan + active subscription (or no
    // subscription row at all, defensive — they're not billable but
    // we'd rather alert than not). We need email + name + plan + id.
    const founders = await this.prisma.founder.findMany({
      where: {
        plan: { notIn: ['trial', 'enterprise'] },
        subscription: { status: { not: 'canceled' } },
      },
      select: {
        id: true,
        email: true,
        name: true,
        plan: true,
      },
    });

    if (founders.length === 0) {
      this.logger.log({ yearMonth }, 'usage-threshold tick — no eligible founders');
      return { scanned: 0, sent: 0, thresholds: [] };
    }

    // Pre-compute pooled active-nurtured totals per founder for this
    // yearMonth in one query instead of N+1.
    const usageRows = await this.prisma.monthlyUsage.findMany({
      where: {
        yearMonth,
        project: { founderId: { in: founders.map((f) => f.id) } },
      },
      select: {
        activeNurturedUsers: true,
        project: { select: { founderId: true } },
      },
    });

    const pooled = new Map<string, number>();
    for (const row of usageRows) {
      pooled.set(
        row.project.founderId,
        (pooled.get(row.project.founderId) ?? 0) + row.activeNurturedUsers,
      );
    }

    const thresholds: UsageThreshold[] = [];
    let sent = 0;
    for (const founder of founders) {
      const pooledUsers = pooled.get(founder.id) ?? 0;
      try {
        const fired = await this.notifier.notifyIfCrossed({
          founderId: founder.id,
          founderEmail: founder.email,
          founderName: founder.name,
          plan: founder.plan,
          pooledUsers,
          yearMonth,
        });
        if (fired !== null) {
          thresholds.push(fired);
          sent++;
        }
      } catch (err) {
        this.logger.error(
          { err, founderId: founder.id },
          'usage-threshold: notifier threw — continuing with next founder',
        );
      }
    }

    this.logger.log(
      { scanned: founders.length, sent, yearMonth, thresholds },
      'usage-threshold tick complete',
    );
    return { scanned: founders.length, sent, thresholds };
  }
}
