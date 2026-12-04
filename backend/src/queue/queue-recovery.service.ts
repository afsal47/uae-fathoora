import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { InvoiceProcessingService } from '../invoices/invoice-processing.service';
import { EVENT_TYPE, INVOICE_STATUS } from '../invoices/invoice.constants';
import { QueueService } from './queue.service';

export type QueueRecoveryTickResult = {
  reconciled: number;
  requeuedFailed: number;
  requeuedOrphans: number;
  stuckSubmittingHandled: number;
  skipped: number;
  errors: number;
};

/**
 * Background sweeper for status recovery / orphan first-pass enqueue.
 *
 * Safe automation only:
 * - SUBMISSION_UNKNOWN + trackingId → reconcile (never blind resubmit)
 * - Orphan QUEUED (no in-flight Redis job) → re-enqueue first-pass submit
 * - Stuck SUBMITTING → reconcile/sync if trackingId; else mark SUBMISSION_UNKNOWN
 *
 * ASP re-pass is disabled: FAILED/REJECTED are never requeued to ASP.
 */
@Injectable()
export class QueueRecoveryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(QueueRecoveryService.name);
  private interval?: NodeJS.Timeout;
  private bootTimer?: NodeJS.Timeout;
  private running = false;
  private lastResult: QueueRecoveryTickResult | null = null;
  private lastRunAt: string | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly queueService: QueueService,
    private readonly invoiceProcessing: InvoiceProcessingService,
  ) {}

  onModuleInit() {
    const enabled =
      (this.config.get<string>('QUEUE_AUTO_RECOVERY_ENABLED') ?? 'true')
        .trim()
        .toLowerCase() !== 'false';

    if (!enabled) {
      this.logger.log(
        'Queue auto-recovery disabled (QUEUE_AUTO_RECOVERY_ENABLED=false).',
      );
      return;
    }

    const intervalMs = this.readPositiveInt(
      'QUEUE_AUTO_RECOVERY_INTERVAL_MS',
      60_000,
    );

    this.logger.log(`Queue auto-recovery started (every ${intervalMs}ms).`);

    this.bootTimer = setTimeout(
      () => {
        void this.tick();
        this.interval = setInterval(() => void this.tick(), intervalMs);
      },
      Math.min(8_000, intervalMs),
    );
  }

  onModuleDestroy() {
    if (this.bootTimer) {
      clearTimeout(this.bootTimer);
      this.bootTimer = undefined;
    }
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = undefined;
    }
  }

  getLastRun() {
    return {
      lastRunAt: this.lastRunAt,
      lastResult: this.lastResult,
    };
  }

  async tick(): Promise<QueueRecoveryTickResult> {
    const empty: QueueRecoveryTickResult = {
      reconciled: 0,
      requeuedFailed: 0,
      requeuedOrphans: 0,
      stuckSubmittingHandled: 0,
      skipped: 0,
      errors: 0,
    };

    if (this.running) {
      return this.lastResult ?? empty;
    }
    this.running = true;

    const result: QueueRecoveryTickResult = { ...empty };

    try {
      const batchSize = this.readPositiveInt(
        'QUEUE_AUTO_RECOVERY_BATCH_SIZE',
        25,
      );
      const orphanMinAgeMs = this.readPositiveInt(
        'QUEUE_ORPHAN_QUEUED_MIN_AGE_MS',
        2 * 60_000,
      );
      const stuckSubmittingMs = this.readPositiveInt(
        'QUEUE_STUCK_SUBMITTING_MS',
        Math.max(10 * 60_000, this.queueService.lockDurationMs * 2),
      );

      result.reconciled += await this.reconcileUnknowns(batchSize, result);
      // FAILED auto-requeue disabled — ASP re-pass not allowed.
      result.requeuedFailed = 0;
      result.requeuedOrphans += await this.requeueOrphanQueued(
        batchSize,
        orphanMinAgeMs,
        result,
      );
      result.stuckSubmittingHandled += await this.handleStuckSubmitting(
        batchSize,
        stuckSubmittingMs,
        result,
      );

      if (
        result.reconciled ||
        result.requeuedFailed ||
        result.requeuedOrphans ||
        result.stuckSubmittingHandled ||
        result.errors
      ) {
        this.logger.log(
          `Queue recovery tick: reconciled=${result.reconciled}, ` +
            `requeuedFailed=${result.requeuedFailed}, ` +
            `orphans=${result.requeuedOrphans}, ` +
            `stuckSubmitting=${result.stuckSubmittingHandled}, ` +
            `skipped=${result.skipped}, errors=${result.errors}`,
        );
      }
    } catch (error: unknown) {
      result.errors += 1;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Queue recovery tick failed: ${message}`);
    } finally {
      this.running = false;
      this.lastResult = result;
      this.lastRunAt = new Date().toISOString();
    }

    return result;
  }

  private async reconcileUnknowns(
    batchSize: number,
    result: QueueRecoveryTickResult,
  ): Promise<number> {
    const rows = await this.prisma.invoice.findMany({
      where: {
        status: INVOICE_STATUS.SUBMISSION_UNKNOWN,
        OR: [
          { aspMessageId: { not: null } },
          { aspReferenceId: { not: null } },
        ],
      },
      select: {
        id: true,
        aspMessageId: true,
        aspReferenceId: true,
      },
      orderBy: { updatedAt: 'asc' },
      take: batchSize,
    });

    let done = 0;
    for (const row of rows) {
      const hasTracking =
        Boolean(row.aspMessageId?.trim()) ||
        Boolean(row.aspReferenceId?.trim());
      if (!hasTracking) {
        result.skipped += 1;
        continue;
      }
      try {
        await this.invoiceProcessing.reconcileAmbiguousSubmission(row.id);
        done += 1;
      } catch (error: unknown) {
        result.errors += 1;
        this.logger.warn(
          `Auto-reconcile invoice ${row.id} failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
    return done;
  }

  private async requeueOrphanQueued(
    batchSize: number,
    minAgeMs: number,
    result: QueueRecoveryTickResult,
  ): Promise<number> {
    const cutoff = new Date(Date.now() - minAgeMs);
    const rows = await this.prisma.invoice.findMany({
      where: {
        status: INVOICE_STATUS.QUEUED,
        updatedAt: { lte: cutoff },
      },
      select: {
        id: true,
        tenantId: true,
        legalEntityId: true,
        aspConnectionId: true,
        aspApiConfigVersionId: true,
        aspConnectionVersionId: true,
        pintRulePackId: true,
      },
      orderBy: { updatedAt: 'asc' },
      take: batchSize,
    });

    let done = 0;
    for (const row of rows) {
      try {
        if (await this.queueService.hasInFlightJob(row.id)) {
          result.skipped += 1;
          continue;
        }
        await this.queueService.enqueueInvoiceSubmission({
          invoiceId: row.id,
          tenantId: row.tenantId,
          legalEntityId: row.legalEntityId,
          aspConnectionId: row.aspConnectionId,
          aspApiConfigVersionId: row.aspApiConfigVersionId,
          aspConnectionVersionId: row.aspConnectionVersionId,
          pintRulePackId: row.pintRulePackId,
        });
        done += 1;
      } catch (error: unknown) {
        result.errors += 1;
        this.logger.warn(
          `Auto-enqueue orphan QUEUED invoice ${row.id} failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
    return done;
  }

  private async handleStuckSubmitting(
    batchSize: number,
    stuckMs: number,
    result: QueueRecoveryTickResult,
  ): Promise<number> {
    const cutoff = new Date(Date.now() - stuckMs);
    const rows = await this.prisma.invoice.findMany({
      where: {
        status: INVOICE_STATUS.SUBMITTING,
        OR: [
          { lastSubmissionAt: { lte: cutoff } },
          { lastSubmissionAt: null, updatedAt: { lte: cutoff } },
        ],
      },
      select: {
        id: true,
        aspMessageId: true,
        aspReferenceId: true,
        status: true,
      },
      orderBy: { updatedAt: 'asc' },
      take: batchSize,
    });

    let done = 0;
    for (const row of rows) {
      const hasTracking =
        Boolean(row.aspMessageId?.trim()) ||
        Boolean(row.aspReferenceId?.trim());
      try {
        if (hasTracking) {
          await this.invoiceProcessing.syncAspStatus(row.id);
          done += 1;
          continue;
        }

        // No trackingId + worker gone: outcome is ambiguous — do not resubmit.
        await this.prisma.invoice.update({
          where: { id: row.id },
          data: {
            status: INVOICE_STATUS.SUBMISSION_UNKNOWN,
            lastSubmissionError:
              'Auto-recovery: SUBMITTING timed out with no ASP trackingId; blind resubmit blocked.',
            events: {
              create: {
                type: EVENT_TYPE.QUEUE_AUTO_RECOVERY,
                fromStatus: INVOICE_STATUS.SUBMITTING,
                toStatus: INVOICE_STATUS.SUBMISSION_UNKNOWN,
                message:
                  'Stuck SUBMITTING recovered to SUBMISSION_UNKNOWN (no trackingId). Manual/ASP investigation required before resubmit.',
              },
            },
          },
        });
        done += 1;
      } catch (error: unknown) {
        result.errors += 1;
        this.logger.warn(
          `Stuck SUBMITTING handler for invoice ${row.id} failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
    return done;
  }

  private readPositiveInt(key: string, fallback: number): number {
    const raw = this.config.get<string>(key);
    if (raw === undefined || raw === null || String(raw).trim() === '') {
      return fallback;
    }
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
  }
}
