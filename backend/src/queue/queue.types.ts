import { QueueJobBucket } from './queue.constants';

export type QueueJobPayload = {
  invoiceId: number;
  tenantId?: string;
  legalEntityId?: string | null;
  aspConnectionId?: string | null;
  /** Pinned ASP API config version for in-flight consistency. */
  aspApiConfigVersionId?: string | null;
  /** Pinned ASP connection version for in-flight consistency. */
  aspConnectionVersionId?: string | null;
  /** Pinned PINT-AE rule pack for this submission. */
  pintRulePackId?: string | null;
};

export type DeadLetterPayload = QueueJobPayload & {
  originalJobId?: string;
  failureReason: string;
  attemptsMade: number;
  failedAt: string;
  lastFailedAt?: string;
};

export type QueueJobView = {
  id: string;
  name: string;
  bucket: QueueJobBucket;
  invoiceId: number | null;
  tenantId?: string | null;
  attemptsMade: number;
  maxAttempts: number;
  timestamp: number | null;
  processedOn: number | null;
  finishedOn: number | null;
  failedReason: string | null;
  delay: number | null;
  data: Record<string, unknown>;
};

export type QueueHealth = {
  mode: 'bullmq' | 'inline';
  redis: {
    configured: boolean;
    connected: boolean;
    host: string | null;
    port: number | null;
    tls: boolean;
  };
  config: {
    attempts: number;
    backoffMs: number;
    jobTimeoutMs: number;
    lockDurationMs: number;
    concurrency: number;
    removeOnComplete: number;
    removeOnFail: number;
    mainQueue: string;
    deadLetterQueue: string;
  };
  counts: {
    waiting: number;
    active: number;
    completed: number;
    failed: number;
    delayed: number;
    permanentlyFailed: number;
  };
  recentFailures: Array<{
    jobId: string;
    invoiceId: number | null;
    attemptsMade: number;
    failedReason: string | null;
    failedAt: string | null;
    permanentlyFailed: boolean;
  }>;
  notes: string[];
};

export type EnqueueResult = {
  enqueued: boolean;
  deduplicated: boolean;
  jobId: string;
  mode: 'bullmq' | 'inline';
};
