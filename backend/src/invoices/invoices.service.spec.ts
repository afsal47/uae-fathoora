import { BadRequestException } from '@nestjs/common';
import { InvoicesService } from './invoices.service';

describe('InvoicesService', () => {
  const tenant = {
    id: 'tenant-1',
    code: 'CITY_MARINE',
    isActive: true,
  };

  const integration = {
    id: 'integration-1',
    tenantId: 'tenant-1',
    code: 'IBMS_BROKING',
    isActive: true,
  };

  const partyExtras = {
    address: {
      line1: 'Office 101, Business Bay',
      city: 'Dubai',
      state: 'DXB',
      countryCode: 'AE',
    },
    legalRegistration: {
      tradeLicense: '1045678',
      schemeAgencyName: 'Department of Economic Development',
    },
  };

  const createInvoiceDto = {
    tenantCode: 'CITY_MARINE',
    sourceSystem: 'IBMS_BROKING',
    idempotencyKey: 'idem-1',
    documentType: 'TAX_INVOICE' as const,
    invoiceNumber: 'INV-1',
    sourceDocumentId: 'DOC-1',
    issueDate: '2026-08-18T00:00:00.000Z',
    dueDate: '2026-09-18',
    currencyCode: 'AED',
    paymentMeans: { code: '30', name: 'Credit transfer' },
    seller: {
      name: 'Seller',
      trn: '100123456700003',
      ...partyExtras,
    },
    buyer: {
      name: 'Buyer',
      trn: '100987654300001',
      ...partyExtras,
    },
    lines: [
      {
        description: 'Policy fee',
        quantity: 1,
        // Tax-inclusive unit price (100 net + 5% VAT)
        unitPrice: 105,
        vatRate: 5,
        vatCategory: 'S',
      },
    ],
  };

  function createService() {
    const prisma = {
      tenant: {
        findUnique: jest.fn().mockResolvedValue(tenant),
        update: jest.fn().mockResolvedValue({ invoiceSequence: 1 }),
      },
      integration: {
        findUnique: jest.fn().mockResolvedValue(integration),
      },
      invoice: {
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst: jest.fn().mockResolvedValue({
          invoiceNumber: 'inv-99',
          issueDate: new Date('2026-08-19'),
        }),
        create: jest.fn().mockResolvedValue({
          id: 'invoice-1',
          invoiceNumber: 'inv-1',
          status: 'QUEUED',
          lines: [],
          events: [],
        }),
      },
    };
    const queueService = {
      enqueueInvoiceSubmission: jest.fn().mockResolvedValue(undefined),
    };
    const aspConnectionResolver = {
      resolveDefaultLegalEntityId: jest.fn().mockResolvedValue('le-1'),
      resolveLegalEntityIdForInvoice: jest.fn().mockResolvedValue('le-1'),
      resolveForLegalEntity: jest.fn().mockResolvedValue({ id: 'conn-1' }),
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

    return {
      service: new InvoicesService(
        prisma as never,
        queueService as never,
        aspConnectionResolver as never,
        submissionPins as never,
      ),
      prisma,
      queueService,
      aspConnectionResolver,
      submissionPins,
    };
  }

  it('queues a newly created invoice for submission', async () => {
    const { service, prisma, queueService } = createService();

    const invoice = await service.create(createInvoiceDto);

    expect(prisma.invoice.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          subtotalAmount: expect.anything(),
          taxAmount: expect.anything(),
          totalAmount: expect.anything(),
          lines: {
            create: [
              expect.objectContaining({
                // Inclusive 105 @ 5% → net 100, tax 5, total 105
                unitPrice: expect.anything(),
                netAmount: expect.anything(),
                taxAmount: expect.anything(),
                totalAmount: expect.anything(),
              }),
            ],
          },
        }),
      }),
    );

    const createArg = prisma.invoice.create.mock.calls[0][0];
    expect(Number(createArg.data.subtotalAmount)).toBe(100);
    expect(Number(createArg.data.taxAmount)).toBe(5);
    expect(Number(createArg.data.totalAmount)).toBe(105);
    expect(Number(createArg.data.lines.create[0].unitPrice)).toBe(100);
    expect(Number(createArg.data.lines.create[0].netAmount)).toBe(100);
    expect(Number(createArg.data.lines.create[0].taxAmount)).toBe(5);
    expect(Number(createArg.data.lines.create[0].totalAmount)).toBe(105);

    expect(queueService.enqueueInvoiceSubmission).toHaveBeenCalledWith(expect.objectContaining({ invoiceId: 'invoice-1', tenantId: 'tenant-1' }));
    expect(invoice.status).toBe('QUEUED');
  });

  it('returns the existing invoice for duplicate idempotency keys', async () => {
    const { service, prisma, queueService } = createService();
    prisma.invoice.findUnique.mockResolvedValueOnce({
      id: 'invoice-existing',
      status: 'SUBMITTED',
      lines: [],
      events: [],
    });

    const invoice = await service.create(createInvoiceDto);

    expect(invoice.id).toBe('invoice-existing');
    expect(prisma.invoice.create).not.toHaveBeenCalled();
    expect(queueService.enqueueInvoiceSubmission).not.toHaveBeenCalled();
  });

  it('accepts non-AED invoices without FX fields', async () => {
    const { service, queueService } = createService();

    const invoice = await service.create({
      ...createInvoiceDto,
      currencyCode: 'USD',
    });

    expect(queueService.enqueueInvoiceSubmission).toHaveBeenCalledWith(expect.objectContaining({ invoiceId: 'invoice-1', tenantId: 'tenant-1' }));
    expect(invoice.status).toBe('QUEUED');
  });

  it('accepts non-AED invoices when FX fields are provided', async () => {
    const { service, queueService } = createService();

    const invoice = await service.create({
      ...createInvoiceDto,
      currencyCode: 'USD',
      taxCurrencyCode: 'AED',
      exchangeRate: 3.6725,
      taxInclusiveAmountInAed: 367.25,
    });

    expect(queueService.enqueueInvoiceSubmission).toHaveBeenCalledWith(expect.objectContaining({ invoiceId: 'invoice-1', tenantId: 'tenant-1' }));
    expect(invoice.status).toBe('QUEUED');
  });

  it('maps IBMS againstDCNoteId and reasonCode onto credit note fields', async () => {
    const { service, prisma } = createService();

    await service.create({
      ...createInvoiceDto,
      documentType: 'CREDIT_NOTE',
      invoiceNumber: 'CN-1',
      sourceDocumentId: 'CN-1',
      idempotencyKey: 'cn-idem-1',
      againstDCNoteId: 'INV-ORIGINAL-99',
      reasonCode: 'DL8.61.1.A',
    });

    const createArg = prisma.invoice.create.mock.calls[0][0];
    const aspPayload = JSON.parse(createArg.data.aspPayload);
    expect(aspPayload.passthrough.againstDCNoteId).toBe('INV-ORIGINAL-99');
    expect(aspPayload.passthrough.creditNoteReasonCode).toBe('DL8.61.1.A');
    expect(aspPayload.passthrough.reasonCode).toBe('DL8.61.1.A');
    expect(aspPayload.passthrough.precedingInvoiceRef).toEqual({
      id: 'inv-99',
      issueDate: '2026-08-19',
    });
  });

  it('rejects credit notes without a reason code', async () => {
    const { service } = createService();

    await expect(
      service.create({
        ...createInvoiceDto,
        documentType: 'CREDIT_NOTE',
        invoiceNumber: 'CN-2',
        sourceDocumentId: 'CN-2',
        idempotencyKey: 'cn-idem-2',
        againstDCNoteId: 'INV-ORIGINAL-99',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects lines that omit vatExemptionReason for exempt categories', async () => {
    const { service } = createService();

    await expect(
      service.create({
        ...createInvoiceDto,
        idempotencyKey: 'exempt-missing-reason',
        lines: [
          {
            description: 'Exempt fee',
            quantity: 1,
            unitPrice: 100,
            vatRate: 0,
            vatCategory: 'E',
          },
        ],
      }),
    ).rejects.toThrow(/vatExemptionReason/);
  });

  it('accepts a tax invoice when address and legal registration are omitted', async () => {
    const { service, queueService } = createService();

    const invoice = await service.create({
      ...createInvoiceDto,
      dueDate: undefined,
      paymentMeans: undefined,
      seller: { name: 'Seller' },
      buyer: { name: 'Buyer' },
    });

    expect(queueService.enqueueInvoiceSubmission).toHaveBeenCalledWith(expect.objectContaining({ invoiceId: 'invoice-1', tenantId: 'tenant-1' }));
    expect(invoice.status).toBe('QUEUED');
  });

  it('resolves TAX_INVOICE with all Outside Scope lines to COMMERCIAL_INVOICE', async () => {
    const { service, prisma } = createService();

    await service.create({
      ...createInvoiceDto,
      documentType: 'TAX_INVOICE',
      // commercial: buyer TRN optional after resolution
      buyer: {
        name: 'Buyer',
        ...partyExtras,
      },
      lines: [
        {
          description: 'Disbursement legal fee',
          quantity: 1,
          unitPrice: 500,
          vatRate: 0,
          vatCategory: 'O',
          vatExemptionReason: 'Disbursement out of scope',
        },
      ],
    });

    expect(prisma.invoice.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          documentType: 'COMMERCIAL_INVOICE',
          taxAmount: expect.anything(),
        }),
      }),
    );
  });
});
