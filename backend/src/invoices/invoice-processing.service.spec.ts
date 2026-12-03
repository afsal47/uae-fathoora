import { ConflictException } from '@nestjs/common';
import { AspTransportError } from '../asp/asp-transport.error';
import { AspSubmissionError } from '../asp/asp.types';
import { InvoiceProcessingService } from './invoice-processing.service';

describe('InvoiceProcessingService', () => {
  function createService() {
    const prisma = {
      invoice: {
        findUnique: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        findFirst: jest.fn(),
      },
      invoiceEvent: {
        create: jest.fn().mockResolvedValue({}),
      },
      invoiceSubmission: {
        create: jest.fn().mockResolvedValue({}),
      },
      tenant: {
        findFirst: jest.fn(),
      },
      integration: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'integration-1',
          code: 'IBMS_BROKING',
        }),
      },
    };
    const queueService: {
      mode: 'inline' | 'bullmq';
      attempts: number;
      concurrency: number;
      lockDurationMs: number;
      getConnection: jest.Mock;
      setInlineProcessor: jest.Mock;
      enqueueInvoiceSubmission: jest.Mock;
      moveToDeadLetter: jest.Mock;
    } = {
      mode: 'inline',
      attempts: 5,
      concurrency: 2,
      lockDurationMs: 180_000,
      getConnection: jest.fn(),
      setInlineProcessor: jest.fn(),
      enqueueInvoiceSubmission: jest.fn().mockResolvedValue(undefined),
      moveToDeadLetter: jest.fn().mockResolvedValue(undefined),
    };
    const adapter = {
      submitInvoice: jest.fn(),
      getDocumentStatus: jest.fn(),
    };
    const aspProviderResolver = {
      resolve: jest.fn().mockReturnValue(adapter),
    };
    const aspConnectionResolver = {
      resolveForLegalEntity: jest.fn().mockResolvedValue({
        id: 'conn-1',
        tenantId: 'tenant-1',
        legalEntityId: 'le-1',
        aspProvider: { code: 'EVATRA', status: 'ACTIVE' },
        credentials: [],
        environment: 'PRODUCTION',
      }),
      toRuntimeWithApiConfig: jest.fn().mockResolvedValue({
        connectionId: 'conn-1',
        tenantId: 'tenant-1',
        legalEntityId: 'le-1',
        providerCode: 'EVATRA',
        environment: 'PRODUCTION',
        origin: 'https://asp.example',
        submitUrl: 'https://asp.example/submit',
        loginPath: '/auth/login',
        statusPathTemplate: '/invoice/get-document-status-by-tracking',
        retryTddPath: '/peppol/tdd/retry-failed',
        getTddPath: '/peppol/get-tdd',
        withdrawTddPath: '/peppol/tdd/withdraw',
        invalidDocumentsPath: '/peppol/invalid-documents',
        invoiceMlsListPath: '/peppol/invoice-mls-list',
        tddMlsListPath: '/peppol/tdd-mls-list',
        invoiceDeletePath: '/invoice/erp/{documentId}',
        invoiceDeleteBulkPath: '/invoice/erp/delete',
        timeoutMs: 30000,
        credentials: { apiKey: 'k', email: 'e@x.com' },
      }),
      resolveDefaultLegalEntityId: jest.fn().mockResolvedValue('le-1'),
      legacyTenantRuntime: jest.fn(),
    };

    const submissionPins = {
      resolvePinsForEnqueue: jest.fn().mockResolvedValue({
        aspApiConfigVersionId: 'cfgver-1',
        aspConnectionVersionId: 'connver-1',
        pintRulePackId: 'pint-ae-1-0-5',
        pintAeRelease: '1.0.5',
        customizationId: 'urn:peppol:pint:billing-1@ae-1',
        profileId: 'urn:peppol:bis:billing',
        aspApiConfigId: 'cfg-1',
        aspConfigVersion: 1,
      }),
    };

    const adminAudits = {
      write: jest.fn().mockResolvedValue({}),
    };

    return {
      service: new InvoiceProcessingService(
        prisma as never,
        queueService as never,
        aspProviderResolver as never,
        aspConnectionResolver as never,
        submissionPins as never,
        adminAudits as never,
      ),
      prisma,
      queueService,
      adapter,
      aspProviderResolver,
      aspConnectionResolver,
      submissionPins,
      adminAudits,
    };
  }

  function queuedInvoice(overrides: Record<string, unknown> = {}) {
    return {
      id: 1,
      tenantId: 'tenant-1',
      legalEntityId: 'le-1',
      aspConnectionId: 'conn-1',
      aspApiConfigVersionId: 'cfgver-1',
      aspConnectionVersionId: 'connver-1',
      pintRulePackId: 'pint-ae-1-0-5',
      pintAeRelease: '1.0.5',
      customizationId: 'urn:peppol:pint:billing-1@ae-1',
      profileId: 'urn:peppol:bis:billing',
      submissionAttempts: 0,
      documentType: 'TAX_INVOICE',
      status: 'QUEUED',
      invoiceNumber: 'INV-1',
      totalAmount: 105,
      currencyCode: 'AED',
      sellerName: 'Seller',
      buyerName: 'Buyer',
      aspPayload: null,
      aspMessageId: null,
      aspReferenceId: null,
      tenant: {
        id: 'tenant-1',
        aspProvider: 'EVATRA',
        code: 'CITY_MARINE',
      },
      integration: {
        code: 'IBMS_BROKING',
      },
      lines: [],
      aspConnection: {
        id: 'conn-1',
        tenantId: 'tenant-1',
        legalEntityId: 'le-1',
        aspProvider: { code: 'EVATRA', status: 'ACTIVE' },
        credentials: [],
      },
      ...overrides,
    };
  }

  it('submits queued invoices and stores provider references', async () => {
    const { service, prisma, adapter } = createService();
    prisma.invoice.findUnique.mockResolvedValue(queuedInvoice());
    prisma.invoice.updateMany.mockResolvedValue({ count: 1 });
    prisma.invoice.update.mockResolvedValue({
      id: 1,
      status: 'SUBMITTED',
      aspMessageId: 'msg-1',
      lines: [],
      events: [],
    });
    adapter.submitInvoice.mockResolvedValue({
      status: 'SUBMITTED',
      aspMessageId: 'msg-1',
      aspReferenceId: 'ref-1',
      payload: { invoiceNumber: 'INV-1' },
      response: { accepted: true },
    });

    const result = await service.processSubmission(1);

    expect(adapter.submitInvoice).toHaveBeenCalled();
    expect(prisma.invoice.updateMany).toHaveBeenCalled();
    expect(result.status).toBe('SUBMITTED');
  });

  it('marks confirmed rejection without leaving outcome unknown', async () => {
    const { service, prisma, adapter } = createService();
    prisma.invoice.findUnique.mockResolvedValue(queuedInvoice());
    prisma.invoice.updateMany.mockResolvedValue({ count: 1 });
    prisma.invoice.update.mockResolvedValue({});
    adapter.submitInvoice.mockRejectedValue(
      new AspSubmissionError('EVATRA returned HTTP 422 from https://asp/submit', {
        rejectionReason: 'Invalid buyer TRN',
      }),
    );

    await expect(service.processSubmission(1)).rejects.toBeInstanceOf(
      AspSubmissionError,
    );

    expect(prisma.invoice.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'REJECTED',
          aspSubmissionStatus: 'REJECTED',
        }),
      }),
    );
  });

  it('on timeout after submit: SUBMISSION_UNKNOWN and does not throw (BullMQ cannot resubmit)', async () => {
    const { service, prisma, adapter } = createService();
    prisma.invoice.findUnique.mockResolvedValue(queuedInvoice());
    prisma.invoice.updateMany.mockResolvedValue({ count: 1 });
    prisma.invoice.update.mockResolvedValue({
      id: 1,
      status: 'SUBMISSION_UNKNOWN',
      lines: [],
      events: [],
    });
    adapter.submitInvoice.mockRejectedValue(
      new AspTransportError('timed out at submit', 'TIMEOUT', true),
    );

    const result = await service.processSubmission(1);

    expect(result.status).toBe('SUBMISSION_UNKNOWN');
    expect(prisma.invoice.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'SUBMISSION_UNKNOWN',
          aspSubmissionStatus: 'UNKNOWN',
        }),
      }),
    );
  });

  it('on auth failure before ASP accepts: FAILED and rethrows for retry', async () => {
    const { service, prisma, adapter } = createService();
    prisma.invoice.findUnique.mockResolvedValue(queuedInvoice());
    prisma.invoice.updateMany.mockResolvedValue({ count: 1 });
    prisma.invoice.update.mockResolvedValue({});
    adapter.submitInvoice.mockRejectedValue(
      new AspSubmissionError('EVATRA returned HTTP 401 from https://asp/login'),
    );

    await expect(service.processSubmission(1)).rejects.toBeInstanceOf(
      AspSubmissionError,
    );
    expect(prisma.invoice.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'FAILED' }),
      }),
    );
  });

  it('skips duplicate queue job when invoice is already SUBMISSION_UNKNOWN', async () => {
    const { service, prisma, adapter } = createService();
    prisma.invoice.findUnique.mockResolvedValue(
      queuedInvoice({ status: 'SUBMISSION_UNKNOWN' }),
    );

    const result = await service.processSubmission(1);

    expect(adapter.submitInvoice).not.toHaveBeenCalled();
    expect(prisma.invoice.updateMany).not.toHaveBeenCalled();
    expect(result.status).toBe('SUBMISSION_UNKNOWN');
  });

  it('prevents two workers from claiming the same invoice', async () => {
    const { service, prisma, adapter } = createService();
    prisma.invoice.findUnique
      .mockResolvedValueOnce(queuedInvoice())
      .mockResolvedValueOnce({
        id: 1,
        status: 'SUBMITTING',
        lines: [],
        events: [],
      });
    // First worker would get count 1; second gets 0.
    prisma.invoice.updateMany.mockResolvedValue({ count: 0 });

    const result = await service.processSubmission(1);

    expect(adapter.submitInvoice).not.toHaveBeenCalled();
    expect(result?.status).toBe('SUBMITTING');
  });

  it('rejects queue jobs when tenantId does not match invoice ownership', async () => {
    const { service, prisma } = createService();
    prisma.invoice.findUnique.mockResolvedValue({
      id: 1,
      tenantId: 'tenant-a',
      status: 'QUEUED',
      tenant: { id: 'tenant-a' },
      integration: {},
      lines: [],
    });

    await expect(
      service.processSubmission(1, {
        invoiceId: 1,
        tenantId: 'tenant-b',
      }),
    ).rejects.toThrow(/tenant mismatch/i);
  });

  it('reconcile without trackingId keeps unresolved and refuses resubmit', async () => {
    const { service, prisma, adminAudits } = createService();
    prisma.invoice.findUnique.mockResolvedValue({
      id: 1,
      invoiceNumber: 'INV-1',
      status: 'SUBMISSION_UNKNOWN',
      aspMessageId: null,
      aspReferenceId: null,
      aspPayload: JSON.stringify({
        passthrough: { documentUuid: '11111111-1111-4111-8111-111111111111' },
      }),
      lines: [],
      events: [],
    });

    await expect(service.reconcileAmbiguousSubmission(1)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prisma.invoiceEvent.create).toHaveBeenCalled();
    expect(adminAudits.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'RECONCILE_ATTEMPTED' }),
    );
    expect(adminAudits.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'RECONCILE_FAILED' }),
    );
  });

  it('reconcile with trackingId polls ASP and records STATUS_RECONCILED', async () => {
    const { service, prisma, adminAudits } = createService();
    prisma.invoice.findUnique.mockResolvedValue({
      id: 1,
      invoiceNumber: 'INV-1',
      status: 'SUBMISSION_UNKNOWN',
      aspMessageId: 'track-1',
      aspReferenceId: 'track-1',
      aspPayload: null,
      lines: [],
      events: [],
    });
    jest.spyOn(service, 'syncAspStatus').mockResolvedValue({
      id: 1,
      status: 'SUBMITTED',
    } as never);

    const result = await service.reconcileAmbiguousSubmission(1);

    expect(service.syncAspStatus).toHaveBeenCalledWith(1);
    expect(prisma.invoiceEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: 'STATUS_RECONCILED',
          toStatus: 'SUBMITTED',
        }),
      }),
    );
    expect(adminAudits.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'RECONCILE_SUCCEEDED' }),
    );
    expect(result.status).toBe('SUBMITTED');
  });

  it('attachTrackingId rejects blank trackingId', async () => {
    const { service, prisma } = createService();
    await expect(
      service.attachTrackingIdAndReconcile(1, '   '),
    ).rejects.toThrow('trackingId is required');
    expect(prisma.invoice.findUnique).not.toHaveBeenCalled();
  });

  it('attachTrackingId rejects non-SUBMISSION_UNKNOWN invoices', async () => {
    const { service, prisma } = createService();
    prisma.invoice.findUnique.mockResolvedValue(
      queuedInvoice({ status: 'FAILED', aspMessageId: null }),
    );
    await expect(
      service.attachTrackingIdAndReconcile(1, 'trk-1'),
    ).rejects.toThrow(/not SUBMISSION_UNKNOWN/);
  });

  it('attachTrackingId stores tracking refs, audits, reconciles, and never resubmits', async () => {
    const { service, prisma, adminAudits, adapter } = createService();
    const unknown = queuedInvoice({
      status: 'SUBMISSION_UNKNOWN',
      aspMessageId: null,
      aspReferenceId: null,
      aspPayload: JSON.stringify({
        passthrough: { documentUuid: '11111111-1111-4111-8111-111111111111' },
      }),
    });
    prisma.invoice.findUnique
      .mockResolvedValueOnce(unknown)
      .mockResolvedValueOnce({
        ...unknown,
        aspMessageId: 'trk-portal-1',
        aspReferenceId: 'trk-portal-1',
      })
      .mockResolvedValue({
        ...unknown,
        aspMessageId: 'trk-portal-1',
        aspReferenceId: 'trk-portal-1',
        tenant: unknown.tenant,
        integration: unknown.integration,
        aspConnection: unknown.aspConnection,
        events: [],
      });
    prisma.invoice.update.mockResolvedValue({
      ...unknown,
      aspMessageId: 'trk-portal-1',
      aspReferenceId: 'trk-portal-1',
      status: 'SUBMISSION_UNKNOWN',
      lines: [],
      events: [],
    });
    jest.spyOn(service, 'syncAspStatus').mockResolvedValue({
      id: 1,
      status: 'ACCEPTED',
      aspSubmissionStatus: 'ACCEPTED',
      peppolDeliveryStatus: 'PENDING',
      taxReportingStatus: 'PENDING',
    } as never);

    const result = await service.attachTrackingIdAndReconcile(1, 'trk-portal-1', {
      actor: 'ops@ikey',
      note: 'from EVATRA portal',
    });

    expect(prisma.invoice.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          aspMessageId: 'trk-portal-1',
          aspReferenceId: 'trk-portal-1',
          events: expect.objectContaining({
            create: expect.objectContaining({
              type: 'TRACKING_ID_ATTACHED',
            }),
          }),
        }),
      }),
    );
    expect(adminAudits.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'ATTACH_TRACKING_ID',
        actor: 'ops@ikey',
      }),
    );
    expect(adminAudits.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'RECONCILE_SUCCEEDED' }),
    );
    expect(adapter.submitInvoice).not.toHaveBeenCalled();
    expect(service.syncAspStatus).toHaveBeenCalledWith(1);
    expect(result.status).toBe('ACCEPTED');
  });

  it('attachTrackingId refuses conflicting existing trackingId', async () => {
    const { service, prisma } = createService();
    prisma.invoice.findUnique.mockResolvedValue(
      queuedInvoice({
        status: 'SUBMISSION_UNKNOWN',
        aspMessageId: 'existing-trk',
        aspReferenceId: 'existing-trk',
      }),
    );

    await expect(
      service.attachTrackingIdAndReconcile(1, 'other-trk'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.invoice.update).not.toHaveBeenCalled();
  });

  it('attachTrackingId with same existing id only reconciles', async () => {
    const { service, prisma, adminAudits } = createService();
    prisma.invoice.findUnique.mockResolvedValue(
      queuedInvoice({
        status: 'SUBMISSION_UNKNOWN',
        aspMessageId: 'trk-1',
        aspReferenceId: 'trk-1',
      }),
    );
    jest.spyOn(service, 'syncAspStatus').mockResolvedValue({
      id: 1,
      status: 'SUBMITTED',
    } as never);

    await service.attachTrackingIdAndReconcile(1, 'trk-1');

    expect(adminAudits.write).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ATTACH_TRACKING_ID' }),
    );
    expect(service.syncAspStatus).toHaveBeenCalledWith(1);
  });

  it('reconcile leaves invoice unresolved when ASP status still unknown', async () => {
    const { service, prisma, adminAudits } = createService();
    prisma.invoice.findUnique.mockResolvedValue(
      queuedInvoice({
        status: 'SUBMISSION_UNKNOWN',
        aspMessageId: 'trk-1',
        aspReferenceId: 'trk-1',
      }),
    );
    jest.spyOn(service, 'syncAspStatus').mockResolvedValue({
      id: 1,
      status: 'SUBMISSION_UNKNOWN',
    } as never);

    const result = await service.reconcileAmbiguousSubmission(1, {
      actor: 'admin',
    });

    expect(result.status).toBe('SUBMISSION_UNKNOWN');
    expect(prisma.invoiceEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: 'STATUS_RECONCILED',
          toStatus: 'SUBMISSION_UNKNOWN',
        }),
      }),
    );
    expect(adminAudits.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'RECONCILE_STILL_UNKNOWN' }),
    );
  });

  it('repeated reconcile while still unknown is allowed; after resolve it is rejected', async () => {
    const { service, prisma, adminAudits } = createService();
    const unknown = queuedInvoice({
      status: 'SUBMISSION_UNKNOWN',
      aspMessageId: 'trk-1',
      aspReferenceId: 'trk-1',
    });
    prisma.invoice.findUnique
      .mockResolvedValueOnce(unknown)
      .mockResolvedValueOnce(unknown)
      .mockResolvedValueOnce({ ...unknown, status: 'COMPLETED' });
    jest.spyOn(service, 'syncAspStatus').mockResolvedValue({
      id: 1,
      status: 'SUBMISSION_UNKNOWN',
    } as never);

    await service.reconcileAmbiguousSubmission(1);
    await service.reconcileAmbiguousSubmission(1);
    expect(
      adminAudits.write.mock.calls.filter(
        (call) => call[0]?.action === 'RECONCILE_STILL_UNKNOWN',
      ),
    ).toHaveLength(2);

    await expect(service.reconcileAmbiguousSubmission(1)).rejects.toThrow(
      /not SUBMISSION_UNKNOWN/,
    );
  });

  it('moves exhausted failures to DLQ and records QUEUE_DEAD_LETTERED', async () => {
    const { service, prisma, queueService } = createService();

    await service.handleWorkerFailure(
      {
        id: 'invoice-1',
        data: { invoiceId: 1, tenantId: 'tenant-1' },
        attemptsMade: 5,
        opts: { attempts: 5 },
      },
      new Error('ASP unreachable'),
    );

    expect(queueService.moveToDeadLetter).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'invoice-1', attemptsMade: 5 }),
      expect.any(Error),
    );
    expect(prisma.invoiceEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          invoiceId: 1,
          type: 'QUEUE_DEAD_LETTERED',
        }),
      }),
    );
  });

  it('does not DLQ intermediate retry failures', async () => {
    const { service, queueService, prisma } = createService();

    await service.handleWorkerFailure(
      {
        id: 'invoice-1',
        data: { invoiceId: 1 },
        attemptsMade: 2,
        opts: { attempts: 5 },
      },
      new Error('temporary'),
    );

    expect(queueService.moveToDeadLetter).not.toHaveBeenCalled();
    expect(prisma.invoiceEvent.create).not.toHaveBeenCalled();
  });
});
