import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import IORedis, { Redis } from 'ioredis';
import { Job, Queue } from 'bullmq';
import { INVOICE_SUBMISSION_JOB } from '../invoices/invoice.constants';
import {
  INVOICE_DLQ_JOB,
  INVOICE_DLQ_NAME,
  QUEUE_DEFAULTS,
  QueueJobBucket,
} from './queue.constants';
import {
  DeadLetterPayload,
  EnqueueResult,
  QueueHealth,
  QueueJobPayload,
  QueueJobView,
} from './queue.types';

export type { QueueJobPayload } from './queue.types';

type InlineProcessor = (payload: QueueJobPayload) => Promise<void>;

@Injectable()
export class QueueService implements OnModuleDestroy {
  private readonly logger = new Logger(QueueService.name);
  private readonly queueMode: 'bullmq' | 'inline';
  private readonly connection?: Redis;
  private readonly queue?: Queue<QueueJobPayload>;
  private readonly deadLetterQueue?: Queue<DeadLetterPayload>;
  private inlineProcessor?: InlineProcessor;

  readonly attempts: number;
  readonly backoffMs: number;
  readonly jobTimeoutMs: number;
  readonly lockDurationMs: number;
  readonly concurrency: number;
  readonly removeOnComplete: number;
  readonly removeOnFail: number;

  private readonly redisHost: string | null;
  private readonly redisPort: number | null;
  private readonly redisTls: boolean;
  private readonly redisConfigured: boolean;

  constructor(
    private readonly configService: ConfigService,
    @Inject('INVOICE_QUEUE_NAME') private readonly queueName: string,
  ) {
    this.attempts = this.readInt('QUEUE_ATTEMPTS', QUEUE_DEFAULTS.attempts);
    this.backoffMs = this.readInt('QUEUE_BACKOFF_MS', QUEUE_DEFAULTS.backoffMs);
    this.jobTimeoutMs = this.readInt(
      'QUEUE_JOB_TIMEOUT_MS',
      QUEUE_DEFAULTS.jobTimeoutMs,
    );
    this.lockDurationMs = this.readInt(
      'QUEUE_LOCK_DURATION_MS',
      Math.max(QUEUE_DEFAULTS.lockDurationMs, this.jobTimeoutMs + 30_000),
    );
    this.concurrency = this.readInt(
      'QUEUE_CONCURRENCY',
      QUEUE_DEFAULTS.concurrency,
    );
    this.removeOnComplete = this.readInt(
      'QUEUE_REMOVE_ON_COMPLETE',
      QUEUE_DEFAULTS.removeOnComplete,
    );
    this.removeOnFail = this.readInt(
      'QUEUE_REMOVE_ON_FAIL',
      QUEUE_DEFAULTS.removeOnFail,
    );

    const redisUrl = this.configService.get<string>('REDIS_URL')?.trim();
    const redisHost = this.configService.get<string>('REDIS_HOST')?.trim();
    const redisPort = Number(
      this.configService.get<string>('REDIS_PORT') ?? 6379,
    );
    const redisPassword =
      this.configService.get<string>('REDIS_PASSWORD')?.trim() || undefined;
    const redisTls =
      (this.configService.get<string>('REDIS_TLS') ?? '')
        .trim()
        .toLowerCase() === 'true';
    const queueModeRaw = (
      this.configService.get<string>('QUEUE_MODE') ?? 'bullmq'
    )
      .trim()
      .toLowerCase();
    const isProduction =
      (this.configService.get<string>('NODE_ENV') ?? 'development')
        .trim()
        .toLowerCase() === 'production';

    this.redisHost = redisHost || this.hostFromUrl(redisUrl) || null;
    this.redisPort = redisUrl ? this.portFromUrl(redisUrl) : redisPort;
    this.redisTls = redisTls || Boolean(redisUrl?.startsWith('rediss://'));
    this.redisConfigured = Boolean(redisUrl || redisHost);

    if (queueModeRaw === 'inline') {
      this.queueMode = 'inline';
      this.logger.warn(
        'QUEUE_MODE=inline — jobs run in-process. Not durable across restarts (dev/fallback only).',
      );
      return;
    }

    if (!this.redisConfigured) {
      if (isProduction || queueModeRaw === 'bullmq') {
        const message =
          'QUEUE_MODE=bullmq requires REDIS_URL or REDIS_HOST. Refusing silent inline fallback.';
        if (isProduction) {
          throw new Error(message);
        }
        this.logger.error(`${message} Falling back to inline for non-production.`);
      }
      this.queueMode = 'inline';
      this.logger.warn(
        'Redis not configured. Falling back to inline queue mode.',
      );
      return;
    }

    this.queueMode = 'bullmq';

    const commonRedis = {
      maxRetriesPerRequest: null as null,
      enableReadyCheck: true,
      keepAlive: 10_000,
      connectTimeout: 10_000,
      retryStrategy: (times: number) => Math.min(times * 200, 5_000),
      ...(redisPassword ? { password: redisPassword } : {}),
      ...(this.redisTls ? { tls: {} } : {}),
    };

    this.connection = redisUrl
      ? new IORedis(redisUrl, commonRedis)
      : new IORedis({
          host: redisHost!,
          port: redisPort,
          ...commonRedis,
        });

    this.connection.on('error', (error: Error) => {
      this.logger.error(`Redis connection error: ${error.message}`);
    });

    const defaultJobOptions = {
      attempts: this.attempts,
      backoff: { type: 'exponential' as const, delay: this.backoffMs },
      timeout: this.jobTimeoutMs,
      removeOnComplete: this.removeOnComplete,
      removeOnFail: this.removeOnFail,
    };

    this.queue = new Queue<QueueJobPayload>(this.queueName, {
      connection: this.connection,
      defaultJobOptions,
    });

    this.deadLetterQueue = new Queue<DeadLetterPayload>(INVOICE_DLQ_NAME, {
      connection: this.connection,
      defaultJobOptions: {
        attempts: 1,
        removeOnComplete: false,
        removeOnFail: false,
      },
    });

    this.logger.log(
      `BullMQ ready (queue=${this.queueName}, dlq=${INVOICE_DLQ_NAME}, ` +
        `attempts=${this.attempts}, backoffMs=${this.backoffMs}, ` +
        `timeoutMs=${this.jobTimeoutMs}, lockMs=${this.lockDurationMs}, ` +
        `concurrency=${this.concurrency}, redis=${this.redisHost ?? redisUrl}).`,
    );
  }

  get mode() {
    return this.queueMode;
  }

  getDeadLetterQueueName() {
    return INVOICE_DLQ_NAME;
  }

  setInlineProcessor(processor: InlineProcessor) {
    this.inlineProcessor = processor;
  }

  getConnection() {
    return this.connection;
  }

  jobIdForInvoice(invoiceId: number) {
    return `invoice-${invoiceId}`;
  }

  dlqJobIdForInvoice(invoiceId: number) {
    return `dlq-invoice-${invoiceId}`;
  }

  /**
   * Enqueue with stable jobId so concurrent producers cannot create duplicates.
   * Existing waiting/active/delayed jobs are left alone (deduplicated).
   * Completed/failed Redis jobs are removed so a controlled requeue can proceed.
   */
  async enqueueInvoiceSubmission(
    payload: QueueJobPayload | number,
  ): Promise<EnqueueResult> {
    const job: QueueJobPayload =
      typeof payload === 'number' ? { invoiceId: payload } : payload;
    const jobId = this.jobIdForInvoice(job.invoiceId);

    if (this.queueMode === 'inline') {
      if (!this.inlineProcessor) {
        throw new Error('Inline queue processor is not registered.');
      }

      setImmediate(() => {
        void this.inlineProcessor?.(job).catch((error: unknown) => {
          const message =
            error instanceof Error ? error.message : String(error);
          this.logger.error(
            `Inline invoice job ${jobId} failed: ${message}`,
          );
        });
      });
      return {
        enqueued: true,
        deduplicated: false,
        jobId,
        mode: 'inline',
      };
    }

    if (!this.queue) {
      throw new ServiceUnavailableException('Invoice queue is not available.');
    }

    const existing = await this.queue.getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      if (
        state === 'waiting' ||
        state === 'active' ||
        state === 'delayed' ||
        state === 'prioritized' ||
        state === 'waiting-children'
      ) {
        this.logger.warn(
          `Skipping duplicate enqueue for ${jobId} (state=${state}).`,
        );
        return {
          enqueued: false,
          deduplicated: true,
          jobId,
          mode: 'bullmq',
        };
      }

      // completed / failed / unknown — remove so a fresh attempt can use the same id
      try {
        await existing.remove();
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : String(error);
        this.logger.warn(
          `Could not remove prior job ${jobId} before re-enqueue: ${message}`,
        );
      }
    }

    // Controlled requeue should clear a prior DLQ entry for the same invoice.
    await this.removeDeadLetterForInvoice(job.invoiceId);

    await this.queue.add(INVOICE_SUBMISSION_JOB, job, { jobId });

    return {
      enqueued: true,
      deduplicated: false,
      jobId,
      mode: 'bullmq',
    };
  }

  /**
   * Copy a permanently failed job into the DLQ. Idempotent per invoice id.
   * Does not delete the original failed job (kept for BullMQ failed list).
   */
  async moveToDeadLetter(
    job: {
      id?: string;
      data: QueueJobPayload;
      attemptsMade: number;
    },
    error: Error,
  ): Promise<void> {
    if (!this.deadLetterQueue) {
      this.logger.error(
        `Cannot DLQ job ${job.id}: dead-letter queue unavailable. ` +
          `invoiceId=${job.data.invoiceId} reason=${error.message}`,
      );
      return;
    }

    const invoiceId = job.data.invoiceId;
    const dlqJobId = this.dlqJobIdForInvoice(invoiceId);
    const failedAt = new Date().toISOString();
    const payload: DeadLetterPayload = {
      invoiceId,
      tenantId: job.data.tenantId,
      legalEntityId: job.data.legalEntityId,
      aspConnectionId: job.data.aspConnectionId,
      originalJobId: job.id,
      failureReason: error.message.slice(0, 2000),
      attemptsMade: job.attemptsMade,
      failedAt,
      lastFailedAt: failedAt,
    };

    const existing = await this.deadLetterQueue.getJob(dlqJobId);
    if (existing) {
      await existing.updateData({
        ...payload,
        failedAt:
          (existing.data as DeadLetterPayload).failedAt ?? failedAt,
        lastFailedAt: failedAt,
      });
      this.logger.warn(
        `Updated DLQ entry ${dlqJobId} for invoice ${invoiceId}: ${error.message}`,
      );
      return;
    }

    await this.deadLetterQueue.add(INVOICE_DLQ_JOB, payload, {
      jobId: dlqJobId,
      removeOnComplete: false,
      removeOnFail: false,
    });

    this.logger.error(
      `Moved invoice ${invoiceId} job ${job.id} to DLQ after ${job.attemptsMade} attempts: ${error.message}`,
    );
  }

  async removeDeadLetterForInvoice(invoiceId: number): Promise<boolean> {
    if (!this.deadLetterQueue) {
      return false;
    }
    const job = await this.deadLetterQueue.getJob(
      this.dlqJobIdForInvoice(invoiceId),
    );
    if (!job) {
      return false;
    }
    await job.remove();
    return true;
  }

  async getDeadLetterJob(
    invoiceId: number,
  ): Promise<Job<DeadLetterPayload> | undefined> {
    if (!this.deadLetterQueue) {
      return undefined;
    }
    return this.deadLetterQueue.getJob(this.dlqJobIdForInvoice(invoiceId));
  }

  /**
   * True when a main-queue job is already waiting/active/delayed for this invoice.
   * Used by the auto-recovery sweeper to avoid duplicate enqueues.
   */
  async hasInFlightJob(invoiceId: number): Promise<boolean> {
    if (this.queueMode !== 'bullmq' || !this.queue) {
      return false;
    }
    const job = await this.queue.getJob(this.jobIdForInvoice(invoiceId));
    if (!job) {
      return false;
    }
    const state = await job.getState();
    return (
      state === 'waiting' ||
      state === 'active' ||
      state === 'delayed' ||
      state === 'prioritized' ||
      state === 'waiting-children'
    );
  }

  async getHealth(): Promise<QueueHealth> {
    const notes: string[] = [];
    const config = {
      attempts: this.attempts,
      backoffMs: this.backoffMs,
      jobTimeoutMs: this.jobTimeoutMs,
      lockDurationMs: this.lockDurationMs,
      concurrency: this.concurrency,
      removeOnComplete: this.removeOnComplete,
      removeOnFail: this.removeOnFail,
      mainQueue: this.queueName,
      deadLetterQueue: INVOICE_DLQ_NAME,
    };

    if (this.queueMode === 'inline') {
      notes.push(
        'Inline mode: jobs are not durable. Redis restart / process crash can drop in-flight work.',
      );
      notes.push(
        'Invoice status + events in SQL remain the source of truth for recovery.',
      );
      return {
        mode: 'inline',
        redis: {
          configured: this.redisConfigured,
          connected: false,
          host: this.redisHost,
          port: this.redisPort,
          tls: this.redisTls,
        },
        config,
        counts: {
          waiting: 0,
          active: 0,
          completed: 0,
          failed: 0,
          delayed: 0,
          permanentlyFailed: 0,
        },
        recentFailures: [],
        notes,
      };
    }

    const connected = await this.pingRedis();
    if (!connected) {
      notes.push(
        'Redis ping failed. Jobs already in Redis are retained; new enqueues may error until Redis recovers.',
      );
    }

    const counts = {
      waiting: 0,
      active: 0,
      completed: 0,
      failed: 0,
      delayed: 0,
      permanentlyFailed: 0,
    };

    try {
      if (this.queue) {
        const c = await this.queue.getJobCounts(
          'waiting',
          'active',
          'completed',
          'failed',
          'delayed',
        );
        counts.waiting = c.waiting ?? 0;
        counts.active = c.active ?? 0;
        counts.completed = c.completed ?? 0;
        counts.failed = c.failed ?? 0;
        counts.delayed = c.delayed ?? 0;
      }
      if (this.deadLetterQueue) {
        // DLQ has no worker — jobs remain waiting indefinitely.
        const dlq = await this.deadLetterQueue.getJobCounts(
          'waiting',
          'delayed',
          'completed',
          'failed',
        );
        counts.permanentlyFailed =
          (dlq.waiting ?? 0) +
          (dlq.delayed ?? 0) +
          (dlq.completed ?? 0) +
          (dlq.failed ?? 0);
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      notes.push(`Could not read queue counts: ${message}`);
    }

    const recentFailures = await this.collectRecentFailures(10);

    notes.push(
      'Permanently failed jobs live in the DLQ. Safe retry only for FAILED/REJECTED invoices — never SUBMISSION_UNKNOWN.',
    );

    return {
      mode: 'bullmq',
      redis: {
        configured: true,
        connected,
        host: this.redisHost,
        port: this.redisPort,
        tls: this.redisTls,
      },
      config,
      counts,
      recentFailures,
      notes,
    };
  }

  async listJobs(
    bucket: QueueJobBucket,
    start = 0,
    end = 49,
  ): Promise<QueueJobView[]> {
    if (this.queueMode === 'inline' || !this.queue) {
      return [];
    }

    if (bucket === 'permanently_failed') {
      if (!this.deadLetterQueue) {
        return [];
      }
      const jobs = await this.deadLetterQueue.getJobs(
        ['waiting', 'delayed', 'completed', 'failed'],
        start,
        end,
        true,
      );
      return jobs.map((job) =>
        this.toJobView(job, 'permanently_failed', {
          failedReason:
            (job.data as DeadLetterPayload).failureReason ??
            job.failedReason ??
            null,
        }),
      );
    }

    const jobs = await this.queue.getJobs([bucket], start, end, true);
    return jobs.map((job) => this.toJobView(job, bucket));
  }

  async onModuleDestroy() {
    await this.queue?.close();
    await this.deadLetterQueue?.close();
    await this.connection?.quit();
  }

  private async collectRecentFailures(limit: number) {
    const rows: QueueHealth['recentFailures'] = [];

    if (this.deadLetterQueue) {
      const dlqJobs = await this.deadLetterQueue.getJobs(
        ['waiting', 'delayed', 'completed', 'failed'],
        0,
        limit - 1,
        true,
      );
      for (const job of dlqJobs) {
        const data = job.data as DeadLetterPayload;
        rows.push({
          jobId: String(job.id),
          invoiceId: data.invoiceId ?? null,
          attemptsMade: data.attemptsMade ?? job.attemptsMade,
          failedReason: data.failureReason ?? job.failedReason ?? null,
          failedAt: data.lastFailedAt ?? data.failedAt ?? null,
          permanentlyFailed: true,
        });
      }
    }

    if (this.queue && rows.length < limit) {
      const failed = await this.queue.getJobs(
        ['failed'],
        0,
        limit - rows.length - 1,
        true,
      );
      for (const job of failed) {
        rows.push({
          jobId: String(job.id),
          invoiceId: job.data?.invoiceId ?? null,
          attemptsMade: job.attemptsMade,
          failedReason: job.failedReason ?? null,
          failedAt: job.finishedOn
            ? new Date(job.finishedOn).toISOString()
            : null,
          permanentlyFailed: false,
        });
      }
    }

    return rows.slice(0, limit);
  }

  private toJobView(
    job: Job,
    bucket: QueueJobBucket,
    overrides: Partial<QueueJobView> = {},
  ): QueueJobView {
    const data = (job.data ?? {}) as Record<string, unknown>;
    const invoiceId =
      typeof data.invoiceId === 'number'
        ? data.invoiceId
        : Number.isFinite(Number(data.invoiceId))
          ? Number(data.invoiceId)
          : null;

    return {
      id: String(job.id),
      name: job.name,
      bucket,
      invoiceId,
      tenantId:
        typeof data.tenantId === 'string' ? data.tenantId : null,
      attemptsMade: job.attemptsMade,
      maxAttempts: job.opts.attempts ?? this.attempts,
      timestamp: job.timestamp ?? null,
      processedOn: job.processedOn ?? null,
      finishedOn: job.finishedOn ?? null,
      failedReason: job.failedReason ?? null,
      delay: job.opts.delay ?? null,
      data,
      ...overrides,
    };
  }

  private async pingRedis(): Promise<boolean> {
    if (!this.connection) {
      return false;
    }
    try {
      const result = await this.connection.ping();
      return result === 'PONG';
    } catch {
      return false;
    }
  }

  private readInt(key: string, fallback: number): number {
    const raw = this.configService.get<string>(key);
    if (raw === undefined || raw === null || String(raw).trim() === '') {
      return fallback;
    }
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
  }

  private hostFromUrl(url?: string | null): string | null {
    if (!url) return null;
    try {
      return new URL(url).hostname || null;
    } catch {
      return null;
    }
  }

  private portFromUrl(url?: string | null): number | null {
    if (!url) return null;
    try {
      const parsed = new URL(url);
      if (parsed.port) return Number(parsed.port);
      return parsed.protocol === 'rediss:' ? 6380 : 6379;
    } catch {
      return null;
    }
  }
}
