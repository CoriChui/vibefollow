/**
 * Queue and job name constants for the DKIM poll worker.
 *
 * The queue is NOT part of the global QueuesModule registration (which holds the
 * ingest / trigger-rules / drafts-deadline queues). EmailDomainsModule registers
 * its own BullMQ queue internally via BullModule.registerQueue.
 */

export const DKIM_POLL_QUEUE_NAME = 'dkim-poll';
export const DKIM_POLL_JOB_NAME = 'dkim-poll';
