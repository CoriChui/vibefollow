import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Logger } from '@nestjs/common';
import { DateTime } from 'luxon';
import { Prisma } from '@prisma/client';
import { QueueName } from '../../queues/queue-names.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  AT_RISK_INACTIVE_DAYS,
  CHURN_AFTER_CANCEL_DAYS,
  ENGAGEMENT_WINDOW_DAYS,
} from './lifecycle.constants.js';

@Processor(QueueName.Lifecycle, { concurrency: 1 })
export class LifecycleSweeperProcessor extends WorkerHost {
  private readonly logger = new Logger(LifecycleSweeperProcessor.name);

  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async process(job: Job): Promise<{
    atRiskAffected: number;
    churnedAffected: number;
    engagementDecayed: number;
    scannedAt: string;
  }> {
    if (job.name !== 'at-risk-sweep') {
      this.logger.warn({ jobName: job.name }, 'Unknown job type — discarding');
      return {
        atRiskAffected: 0,
        churnedAffected: 0,
        engagementDecayed: 0,
        scannedAt: DateTime.utc().toISO(),
      };
    }

    const scannedAt = DateTime.utc().toISO();

    // 1. activated/converted -> at_risk after AT_RISK_INACTIVE_DAYS of silence.
    //    Single SQL UPDATE — no N+1. INTERVAL can't be parameterised as a value
    //    in Prisma raw SQL, so use Prisma.raw for the constant.
    //
    //    `stage_entered_at = now()` is critical for the at_risk_winback
    //    trigger rule's "time in stage ≥ minDaysInactive" gate. Without
    //    this column, the rule would read the backfilled `updated_at`
    //    value (which is already old at the moment of promotion) and
    //    fire the very next cron tick instead of waiting the full
    //    window.
    const atRiskAffected = await this.prisma.$executeRaw`
      UPDATE tracked_users
        SET lifecycle_stage = 'at_risk',
            stage_entered_at = now(),
            updated_at = now()
      WHERE lifecycle_stage IN ('activated', 'converted')
        AND last_event_at IS NOT NULL
        AND last_event_at < now() - INTERVAL ${Prisma.raw(`'${AT_RISK_INACTIVE_DAYS} days'`)}
    `;

    // 2. cancelled -> churned after CHURN_AFTER_CANCEL_DAYS. Anchored on the
    //    user's most recent `subscription_cancelled` event — that's the
    //    real-world cancellation moment. Without this transition, the
    //    `churned_reactivation` trigger rule is structurally unreachable.
    //
    //    `stage_entered_at = now()` is required for churned_reactivation's
    //    `stageEnteredAt: { lte: cutoff }` gate, same reason as the at_risk
    //    block above.
    const churnedAffected = await this.prisma.$executeRaw`
      UPDATE tracked_users tu
        SET lifecycle_stage = 'churned',
            stage_entered_at = now(),
            updated_at = now()
      FROM (
        SELECT tracked_user_id, MAX(occurred_at) AS cancelled_at
        FROM events
        WHERE name = 'subscription_cancelled'
        GROUP BY tracked_user_id
      ) ev
      WHERE tu.id = ev.tracked_user_id
        AND tu.lifecycle_stage = 'cancelled'
        AND ev.cancelled_at < now() - INTERVAL ${Prisma.raw(`'${CHURN_AFTER_CANCEL_DAYS} days'`)}
    `;

    // 3. Decay engagement_score → 0 for users with no events inside the
    //    rolling engagement window. Without this, `recomputeForUser` (which
    //    runs only on event ingest) leaves inactive users frozen at their
    //    last computed score forever — skewing the deadline-cron's
    //    `ORDER BY engagement_score DESC` selection toward stale users
    //    while genuinely engaged users get deprioritised. Idempotent: only
    //    rows with non-zero engagement are touched.
    const engagementDecayed = await this.prisma.$executeRaw`
      UPDATE tracked_users
        SET engagement_score = 0, updated_at = now()
      WHERE engagement_score > 0
        AND (
          last_event_at IS NULL
          OR last_event_at < now() - INTERVAL ${Prisma.raw(`'${ENGAGEMENT_WINDOW_DAYS} days'`)}
        )
    `;

    this.logger.log(
      { atRiskAffected, churnedAffected, engagementDecayed, scannedAt },
      'lifecycle sweep complete',
    );
    return { atRiskAffected, churnedAffected, engagementDecayed, scannedAt };
  }
}
