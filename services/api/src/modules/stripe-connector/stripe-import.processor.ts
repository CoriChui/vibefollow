/**
 * StripeImportProcessor
 *
 * BullMQ worker that paginates a founder's Stripe account and writes
 * customers + lifecycle events through the unchanged IngestService.
 *
 * Concurrency is intentionally 1 — Stripe's rate limits are per-key
 * and hammering with parallel workers would cause 429s.
 *
 * Suppression guarantees (NON-NEGOTIABLE):
 *   - Every applyUserUpsert call passes `{ welcomeSuppressed: true }` —
 *     imported customers are existing users; welcoming them is the
 *     cardinal sin.
 *   - Every applyEventCreate call passes `{ fromImport: true }` —
 *     synthetic history must not dissolve trigger watermarks.
 *
 * Error handling:
 *   - Stripe 401 (StripeAuthenticationError or status 401): marks the
 *     connection revoked + job failed. Does NOT rethrow (would cause an
 *     infinite retry loop against a revoked key).
 *   - Stripe 429 (TooManyRequestsError): rethrows so BullMQ applies the
 *     configured backoff (attempts:3, exponential 5s).
 *   - All other errors bubble and are caught by BullMQ's default handler.
 *
 * Cancellation: the founder can POST cancel mid-import; the processor
 * checks ImportJob.status between customer batches and exits cleanly.
 */

import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { DateTime } from 'luxon';
import Stripe from 'stripe';
import { ImportJobStatus } from '@prisma/client';
import type { EventCreateDto, TrackedUserUpsertDto } from '@ai-revenue-manager/shared';
import { QueueName } from '../../queues/queue-names.js';
import { PrismaService } from '../../database/prisma.service.js';
import { IngestService } from '../ingest/ingest.service.js';
import { StripeConnectionService } from './stripe-connection.service.js';
import {
  customerToUser,
  customerToCanonicalEvents,
  dedupeCustomersByEmail,
} from './stripe-event-mapper.js';
import type { StripeImportJobPayload } from './stripe-import.constants.js';

@Processor(QueueName.StripeImport, { concurrency: 1 })
export class StripeImportProcessor extends WorkerHost {
  private readonly logger = new Logger(StripeImportProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ingest: IngestService,
    private readonly connectionService: StripeConnectionService,
  ) {
    super();
  }

  async process(job: Job<StripeImportJobPayload>): Promise<void> {
    const { jobId, projectId } = job.data;

    // ── 1. Load the ImportJob and transition to importing ─────────────────────
    const importJob = await this.prisma.importJob.findUnique({ where: { id: jobId } });
    if (!importJob) {
      this.logger.error({ jobId }, 'stripe import job not found — skipping');
      return;
    }
    // Bail only on TERMINAL states — completed, cancelled, failed are done; do
    // not reprocess them.  queued AND importing are both valid entry points:
    //   - queued  = first attempt
    //   - importing = BullMQ retry after a 429 rethrow; ingest is idempotent
    //     (event dedupe index + user upsert), so re-entry is safe.
    const terminalStatuses: ImportJobStatus[] = [
      ImportJobStatus.completed,
      ImportJobStatus.cancelled,
      ImportJobStatus.failed,
    ];
    if (terminalStatuses.includes(importJob.status)) {
      this.logger.warn(
        { jobId, status: importJob.status },
        'stripe import job already in terminal state — bailing out',
      );
      return;
    }

    // Only set startedAt on the first entry (when queued); on a retry the row
    // is already importing — re-setting startedAt would overwrite the real start.
    await this.prisma.importJob.update({
      where: { id: jobId },
      data: {
        status: ImportJobStatus.importing,
        ...(importJob.status === ImportJobStatus.queued ? { startedAt: new Date() } : {}),
      },
    });

    // ── 2. Compute the created.gte filter from backfillMonths ─────────────────
    const backfillMonths = importJob.backfillMonths;
    let createdGte: number | undefined;
    if (backfillMonths != null && backfillMonths > 0) {
      createdGte = DateTime.utc().minus({ months: backfillMonths }).toUnixInteger();
    }
    const windowStartUnix = createdGte;

    // ── 3. Get the Stripe client (decrypts the stored key) ────────────────────
    let stripe: Stripe;
    try {
      stripe = await this.connectionService.getClient(projectId);
    } catch (err) {
      await this.failJob(
        jobId,
        'stripe_not_connected',
        err instanceof Error ? err.message : String(err),
      );
      return;
    }

    // ── 4. Paginate customers and process each one ────────────────────────────
    let rowsCreated = 0;
    let rowsUpdated = 0;
    let rowsErrored = 0;

    try {
      // ── Bulk-fetch subscriptions + invoices ONCE, grouped by customer ───────
      // One pass over the whole account instead of two API calls per customer
      // (~2*N round-trips → a handful). CRITICAL: status:'all' on subscriptions
      // — the default list OMITS canceled subscriptions, which would silently
      // drop every subscription_cancelled event from the backfill.
      const subsByCustomer = new Map<string, Stripe.Subscription[]>();
      const invoicesByCustomer = new Map<string, Stripe.Invoice[]>();

      await stripe.subscriptions.list({ status: 'all', limit: 100 }).autoPagingEach((sub) => {
        const custId = typeof sub.customer === 'string' ? sub.customer : sub.customer.id;
        const arr = subsByCustomer.get(custId);
        if (arr) arr.push(sub);
        else subsByCustomer.set(custId, [sub]);
      });
      await stripe.invoices.list({ limit: 100 }).autoPagingEach((inv) => {
        const rawCust = inv.customer;
        if (rawCust == null) return;
        const custId = typeof rawCust === 'string' ? rawCust : rawCust.id;
        const arr = invoicesByCustomer.get(custId);
        if (arr) arr.push(inv);
        else invoicesByCustomer.set(custId, [inv]);
      });

      const listParams: Stripe.CustomerListParams = { limit: 100 };
      if (createdGte !== undefined) {
        listParams.created = { gte: createdGte };
      }

      // ── Collect all customers (one paginated pass), then dedupe by email ─────
      const allCustomers: Stripe.Customer[] = [];
      await stripe.customers.list(listParams).autoPagingEach(async (customer) => {
        if (customer.deleted) return;
        const cancelled = await this.checkCancelled(jobId);
        if (cancelled) {
          this.logger.log({ jobId, projectId }, 'stripe import cancelled mid-flight');
          throw new CancellationSignal();
        }
        allCustomers.push(customer);
      });

      const winners = dedupeCustomersByEmail(allCustomers);
      this.logger.log(
        { jobId, projectId, listed: allCustomers.length, deduped: winners.length },
        'stripe import: deduped customers by email',
      );

      for (const customer of winners) {
        const cancelled = await this.checkCancelled(jobId);
        if (cancelled) {
          this.logger.log({ jobId, projectId }, 'stripe import cancelled mid-flight');
          throw new CancellationSignal();
        }
        try {
          // Look up this customer's subscriptions + invoices from the bulk maps
          // (no per-customer Stripe call).
          const subscriptions = subsByCustomer.get(customer.id) ?? [];
          const invoices = invoicesByCustomer.get(customer.id) ?? [];

          // Map to canonical user upsert
          const { user } = customerToUser(customer, { windowStartUnix });
          const userDto: TrackedUserUpsertDto = {
            external_user_id: user.external_user_id,
            ...(user.email !== undefined ? { email: user.email } : {}),
            ...(user.timezone !== undefined ? { timezone: user.timezone } : {}),
            traits: user.traits,
          };

          // NON-NEGOTIABLE: welcomeSuppressed: true on every imported user
          const upsertResult = await this.ingest.applyUserUpsert(projectId, userDto, {
            welcomeSuppressed: true,
          });

          if (upsertResult.created) {
            rowsCreated++;
          } else {
            rowsUpdated++;
          }

          // Map to canonical events (already sorted ascending by occurredAtUnix)
          const canonicalEvents = customerToCanonicalEvents(customer, subscriptions, invoices, {
            windowStartUnix,
          });

          // Write each event through ingest in ascending occurredAt order
          for (const canonicalEvent of canonicalEvents) {
            // Convert Unix timestamp → ISO via Luxon (NEVER new Date(string))
            const occurredAtIso = DateTime.fromSeconds(canonicalEvent.occurredAtUnix, {
              zone: 'utc',
            }).toISO()!;

            const eventDto: EventCreateDto = {
              external_user_id: customer.id,
              name: canonicalEvent.name,
              properties: canonicalEvent.properties,
            };

            // NON-NEGOTIABLE: fromImport: true on every synthetic event
            await this.ingest.applyEventCreate(projectId, null, eventDto, occurredAtIso, {
              fromImport: true,
            });
          }

          // Update counts after each customer batch
          await this.prisma.importJob.update({
            where: { id: jobId },
            data: { rowsCreated, rowsUpdated, rowsErrored },
          });
        } catch (err) {
          if (err instanceof CancellationSignal) throw err;
          // Per-customer errors are non-fatal — log and continue
          rowsErrored++;
          this.logger.warn(
            {
              jobId,
              customerId: customer.id,
              err: err instanceof Error ? err.message : String(err),
            },
            'error processing stripe customer — continuing',
          );
        }
      }
    } catch (err) {
      // ── Cancellation ───────────────────────────────────────────────────────
      if (err instanceof CancellationSignal) {
        // Status is already 'cancelled' in the DB (set by the cancel endpoint).
        // Write final counts and leave the status as cancelled.
        await this.prisma.importJob.update({
          where: { id: jobId },
          data: { rowsCreated, rowsUpdated, rowsErrored, finishedAt: new Date() },
        });
        this.logger.log({ jobId, projectId }, 'stripe import processor exiting: cancelled');
        return;
      }

      // ── Stripe 401 — key revoked or invalid ────────────────────────────────
      if (this.isStripe401(err)) {
        this.logger.warn({ jobId, projectId }, 'stripe 401 — marking connection revoked');
        await this.connectionService.markRevoked(projectId);
        await this.failJob(
          jobId,
          'stripe_key_revoked',
          'Stripe key was revoked or invalid — reconnect',
        );
        // Do NOT rethrow — that would put the job back in the retry queue
        // against an already-revoked key, causing an infinite 401 loop.
        return;
      }

      // ── Stripe 429 — rate limited → rethrow for BullMQ retry ──────────────
      if (this.isStripe429(err)) {
        this.logger.warn({ jobId, projectId }, 'stripe 429 — rethrowing for BullMQ backoff');
        throw err;
      }

      // ── All other errors — crash the job ──────────────────────────────────
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error({ jobId, projectId, err: message }, 'stripe import crashed');
      await this.failJob(jobId, 'unhandled_error', message);
      return;
    }

    // ── 5. Completed — write final state and update connection ────────────────
    const finalCancelled = await this.checkCancelled(jobId);
    const finalStatus = finalCancelled ? ImportJobStatus.cancelled : ImportJobStatus.completed;

    await this.prisma.importJob.update({
      where: { id: jobId },
      data: {
        status: finalStatus,
        finishedAt: new Date(),
        rowsCreated,
        rowsUpdated,
        rowsErrored,
      },
    });

    if (finalStatus === ImportJobStatus.completed) {
      await this.prisma.stripeConnection.updateMany({
        where: { projectId },
        data: { lastBackfillAt: new Date() },
      });
      this.logger.log(
        { jobId, projectId, rowsCreated, rowsUpdated, rowsErrored },
        'stripe import completed',
      );
    }
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  private async checkCancelled(jobId: string): Promise<boolean> {
    const row = await this.prisma.importJob.findUnique({
      where: { id: jobId },
      select: { status: true },
    });
    return row?.status === ImportJobStatus.cancelled;
  }

  private async failJob(jobId: string, code: string, message: string): Promise<void> {
    try {
      await this.prisma.importJob.update({
        where: { id: jobId },
        data: {
          status: ImportJobStatus.failed,
          finishedAt: new Date(),
          errorMessage: `[${code}] ${message}`,
        },
      });
    } catch (err) {
      this.logger.error(
        { jobId, code, err: String(err) },
        'failed to write import job failure status',
      );
    }
  }

  private isStripe401(err: unknown): boolean {
    if (err instanceof Stripe.errors.StripeAuthenticationError) return true;
    if (err instanceof Stripe.errors.StripeError && err.statusCode === 401) return true;
    // Handle plain Error objects that carry statusCode (used in unit test mocks)
    if (
      err instanceof Error &&
      (err.name === 'StripeAuthenticationError' ||
        (err as unknown as { statusCode?: number }).statusCode === 401)
    ) {
      return true;
    }
    return false;
  }

  private isStripe429(err: unknown): boolean {
    if (err instanceof Stripe.errors.StripeRateLimitError) return true;
    if (err instanceof Stripe.errors.StripeError && err.statusCode === 429) return true;
    // Handle plain Error objects that carry statusCode (used in unit test mocks)
    if (
      err instanceof Error &&
      (err.name === 'StripeRateLimitError' ||
        (err as unknown as { statusCode?: number }).statusCode === 429)
    ) {
      return true;
    }
    return false;
  }
}

/**
 * Internal sentinel thrown inside autoPagingEach to break out of pagination
 * when the import is cancelled. Not a real error — caught immediately in the
 * outer try/catch and handled as a clean exit.
 */
class CancellationSignal extends Error {
  constructor() {
    super('CancellationSignal');
    this.name = 'CancellationSignal';
  }
}
