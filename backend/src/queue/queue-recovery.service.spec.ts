import { QueueRecoveryService } from './queue-recovery.service';

describe('QueueRecoveryService', () => {
  function createService() {
    const config = {
      get: jest.fn((key: string) => {
        if (key === 'QUEUE_AUTO_RECOVERY_ENABLED') return 'true';
        return undefined;
      }),
    };
    const prisma = {
      invoice: {
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn(),
      },
      invoiceEvent: {
        create: jest.fn().mockResolvedValue({}),
      },
    };
    const queueService = {
      hasInFlightJob: jest.fn().mockResolvedValue(false),
      enqueueInvoiceSubmission: jest.fn().mockResolvedValue(undefined),
      lockDurationMs: 60_000,
    };
    const invoiceProcessing = {
      reconcileAmbiguousSubmission: jest.fn().mockResolvedValue({}),
      syncAspStatus: jest.fn().mockResolvedValue({}),
    };

    const service = new QueueRecoveryService(
      config as never,
      prisma as never,
      queueService as never,
      invoiceProcessing as never,
    );

    return { service, prisma, queueService, invoiceProcessing };
  }

  it('reconciles SUBMISSION_UNKNOWN with trackingId and does not requeue FAILED', async () => {
    const { service, prisma, invoiceProcessing } = createService();
    prisma.invoice.findMany
      .mockResolvedValueOnce([
        { id: 1, aspMessageId: 't-1', aspReferenceId: null },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const result = await service.tick();

    expect(invoiceProcessing.reconcileAmbiguousSubmission).toHaveBeenCalledWith(
      1,
    );
    expect(result.reconciled).toBe(1);
    expect(result.requeuedFailed).toBe(0);
  });

  it('re-enqueues orphan QUEUED when no in-flight job exists', async () => {
    const { service, prisma, queueService } = createService();
    prisma.invoice.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 9,
          tenantId: 't1',
          legalEntityId: null,
          aspConnectionId: null,
        },
      ])
      .mockResolvedValueOnce([]);

    const result = await service.tick();

    expect(queueService.enqueueInvoiceSubmission).toHaveBeenCalledWith({
      invoiceId: 9,
      tenantId: 't1',
      legalEntityId: null,
      aspConnectionId: null,
      aspApiConfigVersionId: undefined,
      aspConnectionVersionId: undefined,
      pintRulePackId: undefined,
    });
    expect(result.requeuedOrphans).toBe(1);
  });

  it('marks stuck SUBMITTING without trackingId as SUBMISSION_UNKNOWN (no blind resubmit)', async () => {
    const { service, prisma, invoiceProcessing } = createService();
    prisma.invoice.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 3,
          aspMessageId: null,
          aspReferenceId: null,
          status: 'SUBMITTING',
        },
      ]);
    prisma.invoice.update.mockResolvedValue({});

    const result = await service.tick();

    expect(prisma.invoice.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 3 },
        data: expect.objectContaining({ status: 'SUBMISSION_UNKNOWN' }),
      }),
    );
    expect(result.stuckSubmittingHandled).toBe(1);
  });

  it('never auto-requeues FAILED invoices to ASP', async () => {
    const { service, prisma } = createService();
    prisma.invoice.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const result = await service.tick();

    expect(result.requeuedFailed).toBe(0);
  });
});
