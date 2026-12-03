/** Dead-letter queue for permanently failed invoice submission jobs. */
export const INVOICE_DLQ_NAME = 'invoice-submission-dlq';

export const INVOICE_DLQ_JOB = 'dead-letter-invoice';

/** Production-oriented defaults (override via env). */
export const QUEUE_DEFAULTS = {
  attempts: 5,
  backoffMs: 10_000,
  /** Soft job timeout; processor longer than this fails the attempt. */
  jobTimeoutMs: 120_000,
  /** Worker lock; must exceed jobTimeoutMs so timeout can fire first. */
  lockDurationMs: 180_000,
  concurrency: 2,
  removeOnComplete: 200,
  /** Retain failed jobs for ops visibility (also copied to DLQ). */
  removeOnFail: 500,
} as const;

export type QueueJobBucket =
  | 'waiting'
  | 'active'
  | 'completed'
  | 'failed'
  | 'delayed'
  | 'permanently_failed';
