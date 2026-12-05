import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Invoice } from '@prisma/client';
import { Worker } from 'bullmq';
import { AspConnectionResolverService } from '../asp/asp-connection-resolver.service';
import { AspProviderResolverService } from '../asp/asp-provider-resolver.service';
import { SubmissionPinService } from '../asp/config-versioning/submission-pin.service';
import {
  AspRuntimeCredentials,
  AspSubmissionError,
  AspProviderAdapter,
} from '../asp/asp.types';
import { randomUUID } from 'crypto';
import {
  ASP_SUBMISSION_STATUS,
  HUB_PROCESSING_STATUS,
  TAX_REPORTING_STATUS,
} from '../asp/status/internal-status';
import {
  classifySubmissionFailure,
  SUBMISSION_OUTCOME,
} from '../asp/submission-outcome';
import { AdminAuditService } from '../admin-ops/admin-audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { QueueJobPayload, QueueService } from '../queue/queue.service';
import {
  ASP_SUBMITTABLE_STATUSES,
  EVENT_TYPE,
  INVOICE_QUEUE_NAME,
  INVOICE_STATUS,
  INVOICE_SUBMISSION_JOB,
  InvoiceStatus,
} from './invoice.constants';
import {
  isDocumentUuid,
  resolveDocumentUuid,
} from '../asp/pint-ae-payload.builder';
import {
  mergeFieldsIntoAspPassthrough,
  mergeSubmissionIntoAspPayload,
  parseAspPassthrough,
} from './asp-payload.storage';
import { CreateInvoiceDto } from './dto/create-invoice.dto';
import {
  buildHubTddSnapshot,
  mergeHubTddIntoAspResponse,
  readHubTddFromAspResponse,
  mapTddStatusToTaxReporting,
} from '../asp/providers/evatra/evatra-tdd.util';

@Injectable()
export class InvoiceProcessingService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InvoiceProcessingService.name);
  private worker?: Worker<QueueJobPayload>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly queueService: QueueService,
    private readonly aspProviderResolver: AspProviderResolverService,
    private readonly aspConnectionResolver: AspConnectionResolverService,
    private readonly submissionPins: SubmissionPinService,
    private readonly adminAudits: AdminAuditService,
  ) {}

  onModuleInit() {
    if (this.queueService.mode === 'inline') {
      this.queueService.setInlineProcessor(async (payload) => {
        await this.processSubmission(payload.invoiceId, payload);
      });
      return;
    }

    const connection = this.queueService.getConnection();
    if (!connection) {
      return;
    }

    this.worker = new Worker(
      INVOICE_QUEUE_NAME,
      async (job) => {
        if (job.name !== INVOICE_SUBMISSION_JOB) {
          return;
        }

        await this.processSubmission(job.data.invoiceId, job.data);
      },
      {
        connection,
        concurrency: this.queueService.concurrency,
        lockDuration: this.queueService.lockDurationMs,
        stalledInterval: Math.max(
          5_000,
          Math.floor(this.queueService.lockDurationMs / 2),
        ),
        maxStalledCount: 2,
      },
    );
    this.worker.on('failed', (job, error) => {
      void this.handleWorkerFailure(job ?? undefined, error);
    });
    this.worker.on('error', (error) => {
      this.logger.error(`Invoice worker error: ${error.message}`);
    });
  }

  /**
   * After attempts are exhausted, copy the job to the DLQ and record history.
   * Intermediate failures stay on the BullMQ failed/retry path (exponential backoff).
   */
  async handleWorkerFailure(
    job:
      | {
          id?: string;
          data: QueueJobPayload;
          attemptsMade: number;
          opts: { attempts?: number };
        }
      | undefined,
    error: Error,
  ) {
    this.logger.error(
      `Invoice job ${job?.id ?? 'unknown'} failed (attempt ${job?.attemptsMade ?? '?'}): ${error.message}`,
    );

    if (!job?.data?.invoiceId) {
      return;
    }

    const maxAttempts = job.opts.attempts ?? this.queueService.attempts;
    if (job.attemptsMade < maxAttempts) {
      return;
    }

    try {
      await this.queueService.moveToDeadLetter(job, error);
      await this.prisma.invoiceEvent.create({
        data: {
          invoiceId: job.data.invoiceId,
          type: EVENT_TYPE.QUEUE_DEAD_LETTERED,
          message:
            `Permanently failed after ${job.attemptsMade} attempts: ${error.message}`.slice(
              0,
              1000,
            ),
          payload: JSON.stringify({
            jobId: job.id ?? null,
            attemptsMade: job.attemptsMade,
            maxAttempts,
            failedAt: new Date().toISOString(),
            failureReason: error.message.slice(0, 2000),
          }),
        },
      });
    } catch (dlqError: unknown) {
      const message =
        dlqError instanceof Error ? dlqError.message : String(dlqError);
      this.logger.error(
        `Failed to dead-letter invoice ${job.data.invoiceId}: ${message}`,
      );
    }
  }

  async processSubmission(invoiceId: number, job?: QueueJobPayload) {
    const invoice = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: {
        tenant: true,
        integration: true,
        lines: true,
        legalEntity: true,
        aspConnection: {
          include: { aspProvider: true, credentials: true },
        },
      },
    });

    if (!invoice) {
      throw new NotFoundException(`Invoice ${invoiceId} was not found.`);
    }

    // Revalidate ownership from queue payload when present (tenant isolation).
    if (job?.tenantId && job.tenantId !== invoice.tenantId) {
      throw new BadRequestException(
        `Queue job tenant mismatch for invoice ${invoiceId}.`,
      );
    }

    if (!ASP_SUBMITTABLE_STATUSES.includes(invoice.status as InvoiceStatus)) {
      // Duplicate queue jobs / concurrent workers: never submit when outcome is unknown
      // or another worker already claimed SUBMITTING / terminal states.
      return invoice;
    }

    // Atomic claim so two workers cannot both POST the same invoice to ASP.
    const claimed = await this.prisma.invoice.updateMany({
      where: {
        id: invoice.id,
        status: { in: [...ASP_SUBMITTABLE_STATUSES] },
      },
      data: {
        status: INVOICE_STATUS.SUBMITTING,
        hubProcessingStatus: HUB_PROCESSING_STATUS.QUEUED,
        submissionAttempts: { increment: 1 },
        lastSubmissionAt: new Date(),
        lastSubmissionError: null,
      },
    });

    if (claimed.count === 0) {
      return this.prisma.invoice.findUnique({
        where: { id: invoice.id },
        include: {
          lines: true,
          events: { orderBy: { createdAt: 'asc' } },
        },
      });
    }

    await this.prisma.invoiceEvent.create({
      data: {
        invoiceId: invoice.id,
        type: EVENT_TYPE.SUBMISSION_STARTED,
        fromStatus: invoice.status,
        toStatus: INVOICE_STATUS.SUBMITTING,
        message: 'Invoice submission started.',
      },
    });

    // Hoisted so a failed submit still persists any newly minted BTAE-07 UUID.
    let aspPayload = invoice.aspPayload;
    let passthroughDto: CreateInvoiceDto | undefined;

    try {
      const { provider, runtime, connectionId, legalEntityId } =
        await this.resolveAdapterForInvoice(invoice, job);

      if (aspPayload) {
        try {
          const passthrough = parseAspPassthrough(aspPayload);
          if (passthrough) {
            // BTAE-07: ensure a durable UUID exists before XML build / retry
            const documentUuid = resolveDocumentUuid(
              isDocumentUuid(passthrough.documentUuid)
                ? String(passthrough.documentUuid)
                : undefined,
            );
            if (passthrough.documentUuid !== documentUuid) {
              aspPayload = mergeFieldsIntoAspPassthrough(aspPayload, {
                documentUuid,
              });
            }

            passthroughDto = {
              ...passthrough,
              documentUuid,
              seller: {
                name: invoice.sellerName,
                ...(passthrough.seller as object),
              },
              buyer: {
                name: invoice.buyerName,
                ...(passthrough.buyer as object),
              },
            } as CreateInvoiceDto;
          }
        } catch {
          /* ignore parse errors for legacy records */
        }
      }

      if (!passthroughDto?.documentUuid) {
        const documentUuid = resolveDocumentUuid(passthroughDto?.documentUuid);
        aspPayload = mergeFieldsIntoAspPassthrough(aspPayload, {
          documentUuid,
        });
        passthroughDto = {
          ...(passthroughDto ?? {}),
          documentUuid,
        } as CreateInvoiceDto;
      }

      const result = await provider.submitInvoice({
        tenant: invoice.tenant,
        integration: invoice.integration,
        invoice,
        runtime,
        createInvoiceDto: passthroughDto,
      });
      const statusData = this.buildStatusUpdate(
        result.status,
        result.rejectionReason,
      );
      const normalized = result.normalized;

      const configPin = runtime.integrationConfig
        ? {
            aspApiConfigId: runtime.integrationConfig.apiConfigId,
            aspApiConfigVersionId:
              runtime.integrationConfig.apiConfigVersionId ??
              invoice.aspApiConfigVersionId,
            aspConfigVersion: runtime.integrationConfig.configVersion,
            aspConfigSnapshot: JSON.stringify(
              runtime.integrationConfig.snapshot,
            ),
          }
        : {};

      const mergedPayload = mergeSubmissionIntoAspPayload(
        aspPayload,
        result.payload,
      );
      const xml =
        typeof result.payload?.xml === 'string' ? result.payload.xml : null;

      const updated = await this.prisma.invoice.update({
        where: { id: invoice.id },
        data: {
          status: result.status,
          legalEntityId: legalEntityId || invoice.legalEntityId,
          aspConnectionId: connectionId.startsWith('legacy:')
            ? invoice.aspConnectionId
            : connectionId,
          aspConnectionVersionId:
            runtime.connectionVersionId ?? invoice.aspConnectionVersionId,
          aspMessageId: result.aspMessageId,
          aspReferenceId: result.aspReferenceId,
          ...configPin,
          hubProcessingStatus:
            normalized?.hubProcessingStatus ?? HUB_PROCESSING_STATUS.QUEUED,
          aspSubmissionStatus: normalized?.aspSubmissionStatus ?? null,
          peppolDeliveryStatus: normalized?.peppolDeliveryStatus ?? null,
          taxReportingStatus: normalized?.taxReportingStatus ?? null,
          providerStatusRaw: normalized?.providerStatusRaw ?? null,
          providerResponseCode: normalized?.providerResponseCode ?? null,
          providerErrorMessage: normalized?.providerErrorMessage ?? null,
          // Keep source pass-through (incl. documentUuid); attach submission
          aspPayload: mergedPayload,
          aspResponse: JSON.stringify(result.response),
          submittedAt: statusData.submittedAt,
          acceptedAt: statusData.acceptedAt,
          rejectedAt: statusData.rejectedAt,
          rejectionReason: result.rejectionReason ?? null,
          lastSubmissionError: null,
          events: {
            create: {
              type: EVENT_TYPE.SUBMISSION_SUCCEEDED,
              fromStatus: INVOICE_STATUS.SUBMITTING,
              toStatus: result.status,
              message:
                result.response?.['hubLocal'] === true
                  ? `Invoice accepted in hub only (${runtime.providerCode}; not forwarded to ASP).`
                  : `Invoice submitted to ASP provider ${runtime.providerCode}.`,
            },
          },
        },
        include: {
          lines: true,
          events: {
            orderBy: { createdAt: 'asc' },
          },
        },
      });

      await this.archiveSubmissionAttempt({
        invoiceId: invoice.id,
        attemptNo: (invoice.submissionAttempts ?? 0) + 1,
        status: result.status,
        aspApiConfigVersionId:
          updated.aspApiConfigVersionId ?? invoice.aspApiConfigVersionId,
        aspConnectionVersionId:
          updated.aspConnectionVersionId ?? invoice.aspConnectionVersionId,
        pintRulePackId: invoice.pintRulePackId,
        customizationId: invoice.customizationId,
        profileId: invoice.profileId,
        pintAeRelease: invoice.pintAeRelease,
        xml,
        payloadJson: JSON.stringify(result.payload),
        aspResponse: JSON.stringify(result.response),
      });

      return updated;
    } catch (error) {
      const classified = classifySubmissionFailure(error);
      const message = classified.message;
      const aspResponse = classified.responseBody
        ? JSON.stringify(classified.responseBody)
        : null;
      const documentUuid = this.readDocumentUuid(aspPayload);

      if (classified.ambiguous) {
        // Do not rethrow — BullMQ must not auto-resubmit an unknown outcome.
        const unknownPayload = JSON.stringify({
          outcome: classified.outcome,
          ambiguous: true,
          documentUuid: documentUuid || null,
          aspLookupSupportedBy: 'trackingId',
          note: 'EVATRA document-status requires trackingId. Without it, Hub cannot confirm ASP acceptance; automatic resubmit is blocked.',
        });

        const updated = await this.prisma.invoice.update({
          where: { id: invoice.id },
          data: {
            status: INVOICE_STATUS.SUBMISSION_UNKNOWN,
            aspSubmissionStatus: ASP_SUBMISSION_STATUS.UNKNOWN,
            lastSubmissionError: message.slice(0, 2000),
            providerErrorMessage: message.slice(0, 2000),
            aspResponse,
            ...(aspPayload && aspPayload !== invoice.aspPayload
              ? { aspPayload }
              : {}),
            events: {
              create: {
                type: EVENT_TYPE.SUBMISSION_OUTCOME_UNKNOWN,
                fromStatus: INVOICE_STATUS.SUBMITTING,
                toStatus: INVOICE_STATUS.SUBMISSION_UNKNOWN,
                message: message.slice(0, 1000),
                payload: unknownPayload,
              },
            },
          },
          include: {
            lines: true,
            events: { orderBy: { createdAt: 'asc' } },
          },
        });

        this.logger.warn(
          `Invoice ${invoice.id} left in SUBMISSION_UNKNOWN (${classified.outcome}); auto-resubmit blocked.`,
        );
        return updated;
      }

      const toStatus =
        classified.outcome === SUBMISSION_OUTCOME.CONFIRMED_REJECTION
          ? INVOICE_STATUS.REJECTED
          : INVOICE_STATUS.FAILED;

      await this.prisma.invoice.update({
        where: { id: invoice.id },
        data: {
          status: toStatus,
          aspSubmissionStatus:
            classified.outcome === SUBMISSION_OUTCOME.CONFIRMED_REJECTION
              ? ASP_SUBMISSION_STATUS.REJECTED
              : ASP_SUBMISSION_STATUS.FAILED,
          lastSubmissionError: message.slice(0, 2000),
          providerErrorMessage: message.slice(0, 2000),
          rejectionReason:
            classified.outcome === SUBMISSION_OUTCOME.CONFIRMED_REJECTION
              ? message.slice(0, 2000)
              : undefined,
          rejectedAt:
            classified.outcome === SUBMISSION_OUTCOME.CONFIRMED_REJECTION
              ? new Date()
              : undefined,
          aspResponse,
          // Persist minted documentUuid so retries reuse the same cbc:UUID
          ...(aspPayload && aspPayload !== invoice.aspPayload
            ? { aspPayload }
            : {}),
          events: {
            create: {
              type: EVENT_TYPE.SUBMISSION_FAILED,
              fromStatus: INVOICE_STATUS.SUBMITTING,
              toStatus,
              message: message.slice(0, 1000),
              payload: JSON.stringify({
                outcome: classified.outcome,
                ambiguous: false,
                httpStatus: classified.httpStatus ?? null,
                documentUuid: documentUuid || null,
              }),
            },
          },
        },
      });

      await this.archiveSubmissionAttempt({
        invoiceId: invoice.id,
        attemptNo: (invoice.submissionAttempts ?? 0) + 1,
        status: toStatus,
        aspApiConfigVersionId: invoice.aspApiConfigVersionId,
        aspConnectionVersionId: invoice.aspConnectionVersionId,
        pintRulePackId: invoice.pintRulePackId,
        customizationId: invoice.customizationId,
        profileId: invoice.profileId,
        pintAeRelease: invoice.pintAeRelease,
        aspResponse,
        errorMessage: message,
      });

      // Confirmed failures may be retried by BullMQ / requeue.
      throw error;
    }
  }

  /**
   * Admin recovery: attach an ASP trackingId discovered outside the Hub
   * (e.g. EVATRA portal after a lost HTTP response), then reconcile via ASP status.
   * Never submits a new invoice — only stores tracking refs and polls status.
   */
  async attachTrackingIdAndReconcile(
    invoiceId: number,
    trackingIdRaw: string,
    options?: { actor?: string; note?: string },
  ) {
    const trackingId = trackingIdRaw?.trim() ?? '';
    if (!trackingId) {
      throw new BadRequestException('trackingId is required.');
    }
    if (trackingId.length > 100) {
      throw new BadRequestException(
        'trackingId must be at most 100 characters.',
      );
    }

    const invoice = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
    });

    if (!invoice) {
      throw new NotFoundException(`Invoice ${invoiceId} was not found.`);
    }

    if (invoice.status !== INVOICE_STATUS.SUBMISSION_UNKNOWN) {
      throw new BadRequestException(
        `Invoice ${invoiceId} is ${invoice.status}, not SUBMISSION_UNKNOWN. Attach trackingId is only allowed for ambiguous submissions.`,
      );
    }

    const existing = this.resolveTrackingId(invoice);
    if (existing && existing !== trackingId) {
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        code: 'TRACKING_ID_MISMATCH',
        message: `Invoice ${invoiceId} already has trackingId "${existing}". Call reconcile-submission instead of attaching a different id.`,
        existingTrackingId: existing,
        resubmitAllowed: false,
      });
    }

    const documentUuid = this.readDocumentUuid(invoice.aspPayload);
    const actor = options?.actor?.trim() || 'admin';
    const note = options?.note?.trim() || undefined;

    if (!existing) {
      await this.prisma.invoice.update({
        where: { id: invoiceId },
        data: {
          aspMessageId: trackingId,
          aspReferenceId: trackingId,
          events: {
            create: {
              type: EVENT_TYPE.TRACKING_ID_ATTACHED,
              fromStatus: INVOICE_STATUS.SUBMISSION_UNKNOWN,
              toStatus: INVOICE_STATUS.SUBMISSION_UNKNOWN,
              message: `Admin attached ASP trackingId ${trackingId} for recovery.${
                note ? ` Note: ${note.slice(0, 400)}` : ''
              }`,
              payload: JSON.stringify({
                trackingId,
                documentUuid: documentUuid || null,
                actor,
                note: note || null,
                resubmitAllowed: false,
                source: 'admin_attach',
              }),
            },
          },
        },
      });

      await this.adminAudits.write({
        category: 'invoice',
        action: 'ATTACH_TRACKING_ID',
        actor,
        targetType: 'invoice',
        targetId: String(invoiceId),
        summary: `Attached ASP trackingId to SUBMISSION_UNKNOWN invoice ${invoice.invoiceNumber}`,
        before: {
          status: invoice.status,
          aspMessageId: invoice.aspMessageId,
          aspReferenceId: invoice.aspReferenceId,
          documentUuid: documentUuid || null,
        },
        after: {
          status: INVOICE_STATUS.SUBMISSION_UNKNOWN,
          aspMessageId: trackingId,
          aspReferenceId: trackingId,
          documentUuid: documentUuid || null,
          note: note || null,
        },
      });

      this.logger.log(
        `Admin attached trackingId ${trackingId} to invoice ${invoiceId} (documentUuid=${documentUuid || 'n/a'}).`,
      );
    }

    return this.reconcileAmbiguousSubmission(invoiceId, { actor, note });
  }

  /**
   * Automated recovery for SUBMISSION_UNKNOWN (no staff required).
   * Evidence: EVATRA getDocumentStatus only supports trackingId — not documentUuid.
   * When trackingId exists, poll ASP and reconcile. When missing, keep unresolved
   * and refuse blind resubmit (do not assume ASP idempotency).
   * Never submits a new ASP invoice — status lookup only.
   */
  async reconcileAmbiguousSubmission(
    invoiceId: number,
    options?: { actor?: string; note?: string },
  ) {
    const actor = options?.actor?.trim() || 'admin';
    const note = options?.note?.trim() || undefined;

    const invoice = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: {
        lines: true,
        events: { orderBy: { createdAt: 'asc' } },
      },
    });

    if (!invoice) {
      throw new NotFoundException(`Invoice ${invoiceId} was not found.`);
    }

    if (invoice.status !== INVOICE_STATUS.SUBMISSION_UNKNOWN) {
      throw new BadRequestException(
        `Invoice ${invoiceId} is ${invoice.status}, not SUBMISSION_UNKNOWN. Use sync-status instead.`,
      );
    }

    const trackingId = this.resolveTrackingId(invoice);
    const documentUuid = this.readDocumentUuid(invoice.aspPayload);

    await this.adminAudits.write({
      category: 'invoice',
      action: 'RECONCILE_ATTEMPTED',
      actor,
      targetType: 'invoice',
      targetId: String(invoiceId),
      summary: `Reconcile attempted for SUBMISSION_UNKNOWN invoice ${invoice.invoiceNumber}`,
      before: {
        status: invoice.status,
        aspMessageId: invoice.aspMessageId,
        aspReferenceId: invoice.aspReferenceId,
        documentUuid: documentUuid || null,
      },
      after: {
        trackingId: trackingId || null,
        note: note || null,
        resubmitAllowed: false,
      },
    });

    if (!trackingId) {
      await this.prisma.invoiceEvent.create({
        data: {
          invoiceId: invoice.id,
          type: EVENT_TYPE.STATUS_RECONCILED,
          fromStatus: invoice.status,
          toStatus: invoice.status,
          message:
            'Reconcile skipped: EVATRA status lookup requires trackingId, which was not received before timeout. Automatic resubmit remains blocked.',
          payload: JSON.stringify({
            outcome: SUBMISSION_OUTCOME.AMBIGUOUS_TIMEOUT,
            documentUuid: documentUuid || null,
            aspLookupSupportedBy: 'trackingId',
            resubmitAllowed: false,
            actor,
          }),
        },
      });

      await this.adminAudits.write({
        category: 'invoice',
        action: 'RECONCILE_FAILED',
        actor,
        targetType: 'invoice',
        targetId: String(invoiceId),
        summary: `Reconcile failed: no trackingId on invoice ${invoice.invoiceNumber}`,
        after: {
          code: 'ASP_OUTCOME_UNRESOLVED',
          documentUuid: documentUuid || null,
          resubmitAllowed: false,
        },
      });

      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        code: 'ASP_OUTCOME_UNRESOLVED',
        message:
          'ASP submission outcome is still unknown. EVATRA document-status requires trackingId (not available). Automatic resubmit is blocked to prevent duplicates. Keep the same documentUuid and resolve via ASP support or a later status sync if a trackingId becomes known.',
        documentUuid: documentUuid || null,
        resubmitAllowed: false,
      });
    }

    let synced: Awaited<ReturnType<InvoiceProcessingService['syncAspStatus']>>;
    try {
      synced = await this.syncAspStatus(invoiceId);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'ASP status lookup failed.';
      await this.adminAudits.write({
        category: 'invoice',
        action: 'RECONCILE_FAILED',
        actor,
        targetType: 'invoice',
        targetId: String(invoiceId),
        summary: `Reconcile failed for invoice ${invoice.invoiceNumber}: ASP status lookup error`,
        after: {
          trackingId,
          documentUuid: documentUuid || null,
          error: message.slice(0, 500),
          status: INVOICE_STATUS.SUBMISSION_UNKNOWN,
          resubmitAllowed: false,
        },
      });
      throw error;
    }

    if (synced.status !== INVOICE_STATUS.SUBMISSION_UNKNOWN) {
      await this.prisma.invoiceEvent.create({
        data: {
          invoiceId: invoice.id,
          type: EVENT_TYPE.STATUS_RECONCILED,
          fromStatus: INVOICE_STATUS.SUBMISSION_UNKNOWN,
          toStatus: synced.status,
          message: `Ambiguous submission reconciled via ASP trackingId ${trackingId}.`,
          payload: JSON.stringify({
            trackingId,
            documentUuid: documentUuid || null,
            resubmitAllowed: synced.status === INVOICE_STATUS.FAILED,
            actor,
            note: note || null,
          }),
        },
      });

      await this.adminAudits.write({
        category: 'invoice',
        action: 'RECONCILE_SUCCEEDED',
        actor,
        targetType: 'invoice',
        targetId: String(invoiceId),
        summary: `Reconcile succeeded for invoice ${invoice.invoiceNumber} → ${synced.status}`,
        before: {
          status: INVOICE_STATUS.SUBMISSION_UNKNOWN,
          trackingId,
          documentUuid: documentUuid || null,
        },
        after: {
          status: synced.status,
          aspSubmissionStatus: synced.aspSubmissionStatus ?? null,
          peppolDeliveryStatus: synced.peppolDeliveryStatus ?? null,
          taxReportingStatus: synced.taxReportingStatus ?? null,
          resubmitAllowed: synced.status === INVOICE_STATUS.FAILED,
        },
      });
    } else {
      await this.prisma.invoiceEvent.create({
        data: {
          invoiceId: invoice.id,
          type: EVENT_TYPE.STATUS_RECONCILED,
          fromStatus: INVOICE_STATUS.SUBMISSION_UNKNOWN,
          toStatus: INVOICE_STATUS.SUBMISSION_UNKNOWN,
          message: `ASP status lookup for trackingId ${trackingId} did not resolve the outcome. Invoice remains SUBMISSION_UNKNOWN; automatic resubmit stays blocked.`,
          payload: JSON.stringify({
            trackingId,
            documentUuid: documentUuid || null,
            resubmitAllowed: false,
            actor,
            note: note || null,
          }),
        },
      });

      await this.adminAudits.write({
        category: 'invoice',
        action: 'RECONCILE_STILL_UNKNOWN',
        actor,
        targetType: 'invoice',
        targetId: String(invoiceId),
        summary: `Reconcile left invoice ${invoice.invoiceNumber} unresolved (ASP could not confirm outcome)`,
        after: {
          status: INVOICE_STATUS.SUBMISSION_UNKNOWN,
          trackingId,
          documentUuid: documentUuid || null,
          resubmitAllowed: false,
        },
      });
    }

    return synced;
  }

  /**
   * Poll the invoice tenant's ASP document-status endpoint and reconcile hub status.
   * When ASP status is unchanged, returns the current hub invoice without writing a new event.
   */
  async syncAspStatus(invoiceId: number) {
    const invoice = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: {
        tenant: true,
        integration: true,
        lines: true,
        legalEntity: true,
        aspConnection: {
          include: { aspProvider: true, credentials: true },
        },
        events: {
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!invoice) {
      throw new NotFoundException(`Invoice ${invoiceId} was not found.`);
    }

    const trackingId = this.resolveTrackingId(invoice);
    if (!trackingId) {
      throw new BadRequestException(
        `Invoice ${invoiceId} has no ASP trackingId. Submit or retry first.`,
      );
    }

    const { provider, runtime } = await this.resolveAdapterForInvoice(invoice);
    const knownCompanyId = this.readAspCompanyId(invoice.aspResponse);

    try {
      const result = await provider.getDocumentStatus(
        runtime,
        trackingId,
        knownCompanyId || undefined,
      );
      const nextMessageId = result.trackingId || invoice.aspMessageId;
      const nextReferenceId = result.trackingId || invoice.aspReferenceId;
      const nextRejection = result.rejectionReason ?? null;
      const aspInvoiceId =
        result.invoiceId ||
        this.readAspInvoiceId(JSON.stringify(result.raw)) ||
        this.readAspInvoiceId(invoice.aspResponse) ||
        this.readDocumentUuid(invoice.aspPayload);
      const companyId =
        result.companyId ||
        this.readAspCompanyId(JSON.stringify(result.raw)) ||
        this.readAspCompanyId(invoice.aspResponse);
      const previousHubTdd = readHubTddFromAspResponse(invoice.aspResponse);
      const enrichedAspResponse = {
        ...result.raw,
        ...(companyId ? { companyId } : {}),
        ...(aspInvoiceId ? { invoiceId: aspInvoiceId } : {}),
        trackingId: result.trackingId || trackingId,
        ...(previousHubTdd ? { hubTdd: previousHubTdd } : {}),
      };
      const enrichedAspResponseJson = JSON.stringify(enrichedAspResponse);
      const hadCompanyId = Boolean(this.readAspCompanyId(invoice.aspResponse));
      const hadInvoiceId = Boolean(this.readAspInvoiceId(invoice.aspResponse));
      const idsNewlyLearned =
        (Boolean(companyId) && !hadCompanyId) ||
        (Boolean(aspInvoiceId) && !hadInvoiceId);
      const statusChanged = invoice.status !== result.status;
      const metaChanged =
        (invoice.aspMessageId || null) !== (nextMessageId || null) ||
        (invoice.aspReferenceId || null) !== (nextReferenceId || null) ||
        (invoice.rejectionReason || null) !== nextRejection;

      // Polling should not spam events when ASP status/meta is unchanged.
      // Still quietly store newly discovered companyId/invoiceId for retry,
      // then refresh TDD/tax reporting when ASP ids are known.
      if (!statusChanged && !metaChanged) {
        if (idsNewlyLearned) {
          await this.prisma.invoice.update({
            where: { id: invoice.id },
            data: { aspResponse: enrichedAspResponseJson },
          });
        }
        await this.syncTddTaxReporting(invoice.id);
        return this.prisma.invoice.findUniqueOrThrow({
          where: { id: invoice.id },
          include: {
            lines: true,
            events: { orderBy: { createdAt: 'asc' } },
          },
        });
      }

      const statusData = this.buildStatusUpdate(
        result.status,
        result.rejectionReason,
      );
      const normalized = result.normalized;

      // Document-status keeps tax PENDING unless ASP sends an explicit tax field.
      // TDD sync below is the source of truth for taxReportingStatus.
      await this.prisma.invoice.update({
        where: { id: invoice.id },
        data: {
          status: result.status,
          aspMessageId: nextMessageId,
          aspReferenceId: nextReferenceId,
          acceptedAt: statusData.acceptedAt,
          rejectedAt: statusData.rejectedAt,
          cancelledAt: statusData.cancelledAt,
          rejectionReason: nextRejection,
          lastSubmissionError: null,
          aspSubmissionStatus: normalized?.aspSubmissionStatus ?? undefined,
          peppolDeliveryStatus: normalized?.peppolDeliveryStatus ?? undefined,
          taxReportingStatus:
            invoice.taxReportingStatus === TAX_REPORTING_STATUS.FAILED ||
            invoice.taxReportingStatus === TAX_REPORTING_STATUS.REPORTED ||
            invoice.taxReportingStatus === TAX_REPORTING_STATUS.REJECTED
              ? invoice.taxReportingStatus
              : (normalized?.taxReportingStatus ?? undefined),
          providerStatusRaw: normalized?.providerStatusRaw ?? undefined,
          providerErrorMessage: normalized?.providerErrorMessage ?? undefined,
          aspResponse: enrichedAspResponseJson,
          events: {
            create: {
              type: EVENT_TYPE.ASP_STATUS_SYNCED,
              fromStatus: invoice.status,
              toStatus: result.status,
              message:
                result.message ??
                `Polled ASP document status for trackingId ${trackingId}.`,
              payload: enrichedAspResponseJson,
            },
          },
        },
      });

      await this.syncTddTaxReporting(invoice.id);
      return this.prisma.invoice.findUniqueOrThrow({
        where: { id: invoice.id },
        include: {
          lines: true,
          events: { orderBy: { createdAt: 'asc' } },
        },
      });
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Unknown ASP status sync failure.';
      const aspResponse =
        error instanceof AspSubmissionError && error.responseBody
          ? JSON.stringify(error.responseBody)
          : null;

      await this.prisma.invoice.update({
        where: { id: invoice.id },
        data: {
          lastSubmissionError: message.slice(0, 2000),
          ...(aspResponse ? { aspResponse } : {}),
          events: {
            create: {
              type: EVENT_TYPE.ASP_STATUS_SYNCED,
              fromStatus: invoice.status,
              toStatus: invoice.status,
              message: message.slice(0, 1000),
            },
          },
        },
      });

      throw error;
    }
  }

  /**
   * Resolve adapter from the invoice's ASP connection (preferred) or legacy tenant fields.
   * Provider code is never taken from the invoice request body.
   * Prefer pinned API config / connection versions from queue job or invoice row.
   */
  private async resolveAdapterForInvoice(
    invoice: {
      id: number;
      tenantId: string;
      legalEntityId?: string | null;
      aspConnectionId?: string | null;
      aspApiConfigVersionId?: string | null;
      aspConnectionVersionId?: string | null;
      tenant: Invoice extends never ? never : import('@prisma/client').Tenant;
      aspConnection?:
        | (import('@prisma/client').AspConnection & {
            aspProvider: import('@prisma/client').AspProvider;
            credentials: import('@prisma/client').AspCredential[];
          })
        | null;
    },
    job?: QueueJobPayload,
  ): Promise<{
    provider: AspProviderAdapter;
    runtime: AspRuntimeCredentials;
    connectionId: string;
    legalEntityId: string;
  }> {
    let legalEntityId = invoice.legalEntityId ?? '';
    if (!legalEntityId) {
      legalEntityId =
        await this.aspConnectionResolver.resolveDefaultLegalEntityId(
          invoice.tenantId,
        );
    }

    const apiConfigVersionId =
      job?.aspApiConfigVersionId ?? invoice.aspApiConfigVersionId ?? null;
    const connectionVersionId =
      job?.aspConnectionVersionId ?? invoice.aspConnectionVersionId ?? null;

    try {
      const connection =
        invoice.aspConnection &&
        invoice.aspConnection.tenantId === invoice.tenantId
          ? invoice.aspConnection
          : await this.aspConnectionResolver.resolveForLegalEntity({
              tenantId: invoice.tenantId,
              legalEntityId,
              connectionId: invoice.aspConnectionId,
            });

      if (connection.tenantId !== invoice.tenantId) {
        throw new BadRequestException(
          `ASP connection does not belong to invoice tenant ${invoice.tenantId}.`,
        );
      }

      const runtime = await this.aspConnectionResolver.toRuntimeWithApiConfig(
        connection,
        invoice.tenant,
        {
          apiConfigVersionId,
          connectionVersionId,
        },
      );
      const provider = this.aspProviderResolver.resolve(runtime.providerCode, {
        adapterMode:
          (connection.aspProvider as { adapterMode?: string }).adapterMode ??
          runtime.integrationConfig?.adapterMode,
      });
      return {
        provider,
        runtime,
        connectionId: connection.id,
        legalEntityId: connection.legalEntityId,
      };
    } catch (error) {
      // Opt-in only. Prefer AspConnection; do not silently use tenant.asp* in production.
      if (
        process.env.ENABLE_LEGACY_TENANT_ASP === 'true' &&
        invoice.tenant.aspBaseUrl?.trim()
      ) {
        const runtime = await this.aspConnectionResolver.legacyTenantRuntime(
          invoice.tenant,
        );
        runtime.legalEntityId = legalEntityId;
        const provider = this.aspProviderResolver.resolve(runtime.providerCode);
        this.logger.warn(
          `Invoice ${invoice.id} using legacy tenant ASP fields; migrate to AspConnection.`,
        );
        return {
          provider,
          runtime,
          connectionId: runtime.connectionId,
          legalEntityId,
        };
      }
      throw error;
    }
  }

  /** Append-only archive of each submission attempt (XML + version pins). */
  private async archiveSubmissionAttempt(params: {
    invoiceId: number;
    attemptNo: number;
    status: string;
    aspApiConfigVersionId?: string | null;
    aspConnectionVersionId?: string | null;
    pintRulePackId?: string | null;
    customizationId?: string | null;
    profileId?: string | null;
    pintAeRelease?: string | null;
    xml?: string | null;
    payloadJson?: string | null;
    aspResponse?: string | null;
    errorMessage?: string | null;
  }) {
    try {
      await this.prisma.invoiceSubmission.create({
        data: {
          id: randomUUID(),
          invoiceId: params.invoiceId,
          attemptNo: params.attemptNo,
          status: params.status,
          aspApiConfigVersionId: params.aspApiConfigVersionId ?? null,
          aspConnectionVersionId: params.aspConnectionVersionId ?? null,
          pintRulePackId: params.pintRulePackId ?? null,
          customizationId: params.customizationId ?? null,
          profileId: params.profileId ?? null,
          pintAeRelease: params.pintAeRelease ?? null,
          xml: params.xml ?? null,
          payloadJson: params.payloadJson ?? null,
          aspResponse: params.aspResponse ?? null,
          errorMessage: params.errorMessage?.slice(0, 2000) ?? null,
        },
      });
    } catch (error) {
      this.logger.warn(
        `Failed to archive submission for invoice ${params.invoiceId} attempt ${params.attemptNo}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /**
   * Fetch Peppol TDD for an invoice, persist hubTdd snapshot, and align
   * taxReportingStatus. Safe no-op when ASP ids are missing or provider
   * has no TDD path.
   */
  async syncTddTaxReporting(invoiceId: number): Promise<void> {
    const invoice = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: {
        tenant: true,
        integration: true,
        legalEntity: true,
        aspConnection: {
          include: { aspProvider: true, credentials: true },
        },
      },
    });
    if (!invoice) return;

    const aspInvoiceId =
      this.readAspInvoiceId(invoice.aspResponse) ||
      this.readDocumentUuid(invoice.aspPayload);
    const companyId = this.readAspCompanyId(invoice.aspResponse);
    if (!aspInvoiceId || !companyId) return;

    try {
      const { provider, runtime } =
        await this.resolveAdapterForInvoice(invoice);
      const tdd = await provider.getTdd(runtime, aspInvoiceId, companyId);
      let mlsItems;
      if (tdd.tddId?.trim()) {
        try {
          const mls = await provider.getTddMlsList(
            runtime,
            tdd.tddId.trim(),
            companyId,
          );
          mlsItems = mls.items;
        } catch (mlsError) {
          this.logger.warn(
            `TDD MLS sync skipped for invoice ${invoiceId}: ${
              mlsError instanceof Error ? mlsError.message : String(mlsError)
            }`,
          );
        }
      }

      const previous = readHubTddFromAspResponse(invoice.aspResponse);
      const snapshot = buildHubTddSnapshot({ tdd, mlsItems, previous });
      const taxReportingStatus = mapTddStatusToTaxReporting(snapshot.status);
      const aspResponse = mergeHubTddIntoAspResponse(
        invoice.aspResponse,
        snapshot,
      );

      await this.prisma.invoice.update({
        where: { id: invoice.id },
        data: {
          aspResponse,
          ...(taxReportingStatus ? { taxReportingStatus } : {}),
          ...(snapshot.lastError
            ? { providerErrorMessage: snapshot.lastError.slice(0, 2000) }
            : {}),
        },
      });
    } catch (error) {
      this.logger.warn(
        `TDD tax sync skipped for invoice ${invoiceId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private resolveTrackingId(
    invoice: Pick<Invoice, 'aspMessageId' | 'aspReferenceId'>,
  ) {
    return invoice.aspMessageId?.trim() || invoice.aspReferenceId?.trim() || '';
  }

  /** ASP company id returned on document-status / submit responses. */
  private readAspCompanyId(raw?: string | null): string {
    if (!raw?.trim()) return '';
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const value = parsed.companyId ?? parsed.company_id ?? parsed.compId;
      return typeof value === 'string' ? value.trim() : '';
    } catch {
      return '';
    }
  }

  /**
   * ASP invoice UUID for Peppol TDD retry (not Hub id / trackingId).
   * Evatra document-status stores it as documentId; retry API calls it invoiceId.
   */
  private readAspInvoiceId(raw?: string | null): string {
    if (!raw?.trim()) return '';
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const direct =
        parsed.invoiceId ??
        parsed.invoice_id ??
        parsed.invalidInvoiceId ??
        parsed.invalid_invoice_id ??
        parsed.documentId ??
        parsed.document_id;
      if (typeof direct === 'string' && isDocumentUuid(direct)) {
        return direct.trim();
      }
      for (const nestedKey of ['invoice', 'document', 'tdd', 'data']) {
        const nested = parsed[nestedKey];
        if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
          const row = nested as Record<string, unknown>;
          const value =
            row.invoiceId ??
            row.invoice_id ??
            row.invalidInvoiceId ??
            row.documentId ??
            row.document_id ??
            row.id;
          if (typeof value === 'string' && isDocumentUuid(value)) {
            return value.trim();
          }
        }
      }
      return '';
    } catch {
      return '';
    }
  }

  /** Hub-minted PINT cbc:UUID from aspPayload; usable when ASP mirrors it as invoiceId. */
  private readDocumentUuid(aspPayload?: string | null): string {
    const passthrough = parseAspPassthrough(aspPayload);
    const value = passthrough?.documentUuid;
    return isDocumentUuid(value) ? String(value).trim() : '';
  }

  private readAspErrorMessage(body?: Record<string, unknown> | null): string {
    if (!body) return '';
    const value =
      body.errorMessage ?? body.message ?? body.errorTitle ?? body.error;
    return typeof value === 'string' ? value.trim() : '';
  }

  async onModuleDestroy() {
    await this.worker?.close();
  }

  private buildStatusUpdate(
    status: InvoiceStatus,
    rejectionReason?: string | null,
  ) {
    const now = new Date();
    const update: {
      submittedAt?: Date;
      acceptedAt?: Date;
      rejectedAt?: Date;
      cancelledAt?: Date;
    } = {};

    if (
      status === INVOICE_STATUS.SUBMITTED ||
      status === INVOICE_STATUS.ACCEPTED ||
      status === INVOICE_STATUS.COMPLETED ||
      status === INVOICE_STATUS.REJECTED
    ) {
      update.submittedAt = now;
    }

    if (
      status === INVOICE_STATUS.ACCEPTED ||
      status === INVOICE_STATUS.COMPLETED
    ) {
      update.acceptedAt = now;
    }

    if (status === INVOICE_STATUS.REJECTED || rejectionReason) {
      update.rejectedAt = now;
    }

    if (status === INVOICE_STATUS.CANCELLED) {
      update.cancelledAt = now;
    }

    return update;
  }
}
