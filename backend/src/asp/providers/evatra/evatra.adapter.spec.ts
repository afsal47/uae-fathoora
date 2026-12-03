import { EvatraAdapter } from './evatra.adapter';
import { EvatraAuthService } from './evatra-auth.service';
import { EvatraRequestMapper } from './evatra-request.mapper';
import { EvatraResponseMapper } from './evatra-response.mapper';
import { EvatraStatusMapper } from './evatra-status.mapper';
import { AspSubmissionContext, AspSubmissionError } from '../../asp.types';

jest.mock('../../pint-ae-payload.builder', () => ({
  buildPintAePayload: jest.fn(() => ({ document: 'pint' })),
}));

jest.mock('../../pint-ae-xml.builder', () => ({
  buildPintAeXml: jest.fn(() => '<Invoice>INV-1001</Invoice>'),
}));

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  };
}

describe('EvatraAdapter', () => {
  const context = {
    tenant: {
      id: 'tenant-1',
      code: 'CITY_MARINE',
      aspInvoiceType: 'UAE_PINT',
      aspBusinessType: 'B2B',
      aspInvoiceSource: 'ERP',
    },
    invoice: { invoiceNumber: 'INV-1001', id: 1 },
    runtime: {
      connectionId: 'conn-1',
      tenantId: 'tenant-1',
      legalEntityId: 'le-1',
      providerCode: 'EVATRA',
      environment: 'PRODUCTION',
      origin: 'https://asp.example',
      submitUrl: 'https://asp.example/api/v1/invoices',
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
      timeoutMs: 30_000,
      credentials: {
        apiKey: 'tenant-asp-key',
        email: 'user@example.com',
      },
    },
  } as unknown as AspSubmissionContext;

  const loginBody = {
    jwt: 'jwt-1',
    expirationDate: '2099-01-01T00:00:00.000Z',
  };

  let fetchMock: jest.Mock;
  let adapter: EvatraAdapter;

  beforeEach(() => {
    fetchMock = jest.fn(async (url: string) => {
      if (String(url).endsWith('/auth/login')) {
        return jsonResponse(200, loginBody);
      }
      return jsonResponse(200, { status: 'SUBMITTED', uuid: 'msg-1' });
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    adapter = new EvatraAdapter(
      new EvatraAuthService(),
      new EvatraRequestMapper(),
      new EvatraResponseMapper(),
      new EvatraStatusMapper(),
    );
  });

  it('logs in, then posts the Peppol XML as base64 with the R-Auth token', async () => {
    const result = await adapter.submitInvoice(context);

    expect(fetchMock).toHaveBeenCalledTimes(2);

    const [loginUrl, loginInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(loginUrl).toBe('https://asp.example/auth/login');
    expect(loginInit.method).toBe('POST');
    expect(JSON.parse(String(loginInit.body))).toEqual({
      apiKey: 'tenant-asp-key',
      email: 'user@example.com',
    });

    const [calledUrl, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(calledUrl).toBe('https://asp.example/api/v1/invoices');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'R-Auth': 'jwt-1',
    });
    expect(JSON.parse(String(init.body))).toEqual({
      apiKey: 'tenant-asp-key',
      base64Document: Buffer.from('<Invoice>INV-1001</Invoice>', 'utf8').toString(
        'base64',
      ),
      invoiceType: 'UAE_PINT',
      businessType: 'B2B',
      invoiceSource: 'ERP',
    });
    expect(result.status).toBe('SUBMITTED');
    expect(result.aspMessageId).toBe('msg-1');
    expect(result.normalized?.peppolDeliveryStatus).toBe('PENDING');
  });

  it('reuses a cached token for the next invoice', async () => {
    await adapter.submitInvoice(context);
    await adapter.submitInvoice(context);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[0][0]).toBe('https://asp.example/auth/login');
    expect(fetchMock.mock.calls[1][0]).toBe('https://asp.example/api/v1/invoices');
    expect(fetchMock.mock.calls[2][0]).toBe('https://asp.example/api/v1/invoices');
  });

  it('stores the Evatra trackingId as the ASP reference', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith('/auth/login')) {
        return jsonResponse(200, loginBody);
      }
      return jsonResponse(200, {
        status: 'SUBMITTED',
        trackingId: 'trk-9',
      });
    });

    const result = await adapter.submitInvoice(context);
    expect(result.aspReferenceId).toBe('trk-9');
  });

  it('does not invent success when login fails', async () => {
    fetchMock.mockResolvedValue(jsonResponse(401, { message: 'denied' }));
    await expect(adapter.submitInvoice(context)).rejects.toBeInstanceOf(
      AspSubmissionError,
    );
  });

  it('deletes one unsent ERP invoice via DELETE /invoice/erp/{documentId}', async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith('/auth/login')) {
        return jsonResponse(200, loginBody);
      }
      if (String(url).includes('/invoice/erp/') && init?.method === 'DELETE') {
        return jsonResponse(200, {
          documentId: '550e8400-e29b-41d4-a716-446655440000',
          status: 'DELETED',
          contentPreserved: false,
          message: 'Invoice deleted.',
        });
      }
      return jsonResponse(500, { message: 'unexpected' });
    });

    const result = await adapter.deleteInvoice(
      context.runtime,
      '550e8400-e29b-41d4-a716-446655440000',
    );

    expect(result.ok).toBe(true);
    expect(result.deleted).toBe(1);
    expect(result.refused).toBe(0);
    expect(result.results[0]).toMatchObject({
      documentId: '550e8400-e29b-41d4-a716-446655440000',
      status: 'DELETED',
    });

    const deleteCall = fetchMock.mock.calls.find(
      (call) => (call[1] as RequestInit | undefined)?.method === 'DELETE',
    );
    expect(deleteCall?.[0]).toBe(
      'https://asp.example/invoice/erp/550e8400-e29b-41d4-a716-446655440000',
    );
    expect(deleteCall?.[1]).toMatchObject({
      method: 'DELETE',
      headers: {
        Accept: 'application/json',
        'R-Auth': 'jwt-1',
      },
    });
  });

  it('returns refused for single delete when Evatra returns 409 already sent', async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith('/auth/login')) {
        return jsonResponse(200, loginBody);
      }
      if (init?.method === 'DELETE') {
        return jsonResponse(409, {
          documentId: 'doc-sent',
          status: 'REFUSED',
          errorCode: 'INVOICE_ALREADY_SENT',
          currentStatus: 'SENT_TO_PEPPOL',
          message: 'This invoice has been sent successfully and cannot be deleted.',
          contentPreserved: true,
        });
      }
      return jsonResponse(500, { message: 'unexpected' });
    });

    const result = await adapter.deleteInvoice(context.runtime, 'doc-sent');
    expect(result.ok).toBe(false);
    expect(result.deleted).toBe(0);
    expect(result.refused).toBe(1);
    expect(result.results[0].errorCode).toBe('INVOICE_ALREADY_SENT');
  });

  it('bulk-deletes via POST /invoice/erp/delete with per-document results', async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith('/auth/login')) {
        return jsonResponse(200, loginBody);
      }
      if (String(url).endsWith('/invoice/erp/delete') && init?.method === 'POST') {
        return jsonResponse(200, {
          deleted: 1,
          refused: 1,
          results: [
            {
              documentId: 'doc-ok',
              status: 'DELETED',
              contentPreserved: false,
            },
            {
              documentId: 'doc-sent',
              status: 'REFUSED',
              errorCode: 'INVOICE_ALREADY_SENT',
              message: 'Already sent.',
              contentPreserved: true,
            },
          ],
        });
      }
      return jsonResponse(500, { message: 'unexpected' });
    });

    const result = await adapter.deleteInvoices(context.runtime, [
      'doc-ok',
      'doc-sent',
    ]);

    expect(result.ok).toBe(false);
    expect(result.deleted).toBe(1);
    expect(result.refused).toBe(1);
    expect(result.results).toHaveLength(2);

    const bulkCall = fetchMock.mock.calls.find((call) =>
      String(call[0]).endsWith('/invoice/erp/delete'),
    );
    expect(bulkCall?.[1]).toMatchObject({ method: 'POST' });
    expect(JSON.parse(String((bulkCall?.[1] as RequestInit).body))).toEqual({
      documentIds: ['doc-ok', 'doc-sent'],
    });
  });

  it('rejects empty or oversized bulk delete id lists', async () => {
    await expect(
      adapter.deleteInvoices(context.runtime, []),
    ).rejects.toThrow(/documentIds is required/);
    await expect(
      adapter.deleteInvoices(
        context.runtime,
        Array.from({ length: 101 }, (_, i) => `doc-${i}`),
      ),
    ).rejects.toThrow(/more than 100/);
  });

  it('polls get-document-status-by-tracking when companyId is known', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith('/auth/login')) {
        return jsonResponse(200, loginBody);
      }
      if (String(url).includes('/invoice/get-document-status-by-tracking')) {
        return jsonResponse(200, {
          trackingId: 'trk-1',
          documentId: 'doc-9',
          companyId: 'co-1',
          processStatus: 'COMPLETED',
          invoiceStatus: 'ARCHIVED_EXTERNAL',
          documentStatus: 'SENT',
        });
      }
      return jsonResponse(500, { message: 'unexpected' });
    });

    const result = await adapter.getDocumentStatus(
      context.runtime,
      'trk-1',
      'co-1',
    );

    expect(result.status).toBe('COMPLETED');
    expect(result.trackingId).toBe('trk-1');
    expect(result.invoiceId).toBe('doc-9');
    expect(result.companyId).toBe('co-1');

    const statusCall = fetchMock.mock.calls.find((call) =>
      String(call[0]).includes('/invoice/get-document-status-by-tracking'),
    );
    expect(String(statusCall?.[0])).toContain('companyId=co-1');
    expect(String(statusCall?.[0])).toContain('trackingId=trk-1');
    expect(statusCall?.[1]).toMatchObject({
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'R-Auth': 'jwt-1',
      },
    });
  });

  it('retries a failed Peppol TDD via POST /peppol/tdd/retry-failed', async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith('/auth/login')) {
        return jsonResponse(200, loginBody);
      }
      if (
        String(url).includes('/peppol/tdd/retry-failed') &&
        init?.method === 'POST'
      ) {
        return jsonResponse(200, { message: 'retry accepted' });
      }
      return jsonResponse(500, { message: 'unexpected' });
    });

    const result = await adapter.retryTddFailed(context.runtime, {
      companyId: 'co-99',
      invoiceId: 'inv-555',
    });
    expect(result.ok).toBe(true);

    const call = fetchMock.mock.calls.find((row) =>
      String(row[0]).includes('/peppol/tdd/retry-failed'),
    );
    expect(String(call?.[0])).toContain('companyId=co-99');
    expect(String(call?.[0])).toContain('invoiceId=inv-555');
  });

  it('withdraws a failed Peppol TDD via POST /peppol/tdd/withdraw', async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith('/auth/login')) {
        return jsonResponse(200, loginBody);
      }
      if (
        String(url).includes('/peppol/tdd/withdraw') &&
        init?.method === 'POST'
      ) {
        return jsonResponse(200, { message: 'withdrawn' });
      }
      return jsonResponse(500, { message: 'unexpected' });
    });

    const result = await adapter.withdrawTdd(context.runtime, {
      companyId: 'co-99',
      invalidInvoiceId: 'bad-1',
    });
    expect(result.ok).toBe(true);
    expect(result.message).toContain('withdrawn');

    const call = fetchMock.mock.calls.find((row) =>
      String(row[0]).includes('/peppol/tdd/withdraw'),
    );
    expect(String(call?.[0])).toContain('companyId=co-99');
    expect(String(call?.[0])).toContain('invalidInvoiceId=bad-1');
  });

  it('fetches Peppol TDD detail via GET /peppol/get-tdd', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith('/auth/login')) {
        return jsonResponse(200, loginBody);
      }
      if (String(url).includes('/peppol/get-tdd')) {
        return jsonResponse(200, {
          tddId: '3fa85f64-5717-4562-b3fc-2c963f66afa6',
          status: 'TDD_ACKNOWLEDGED',
          role: 'SENDER',
          country: 'AE',
          documentScope: 'DOMESTIC',
          documentType: 'INVOICE',
          taxExclusiveAmount: 100,
          totalAmount: 105,
          xmlBase64: 'PHhtbD4=',
        });
      }
      return jsonResponse(500, { message: 'unexpected' });
    });

    const result = await adapter.getTdd(context.runtime, 'inv-555', 'co-99');
    expect(result.ok).toBe(true);
    expect(result.status).toBe('TDD_ACKNOWLEDGED');
    expect(result.tddId).toBe('3fa85f64-5717-4562-b3fc-2c963f66afa6');
    expect(result.xmlBase64).toBe('PHhtbD4=');
    expect(result.totalAmount).toBe(105);

    const tddCall = fetchMock.mock.calls.find((call) =>
      String(call[0]).includes('/peppol/get-tdd'),
    );
    expect(String(tddCall?.[0])).toContain('companyId=co-99');
    expect(String(tddCall?.[0])).toContain('invoiceId=inv-555');
    expect(tddCall?.[1]).toMatchObject({
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'R-Auth': 'jwt-1',
      },
    });
  });

  it('lists Peppol invalid documents via GET /peppol/invalid-documents', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith('/auth/login')) {
        return jsonResponse(200, loginBody);
      }
      if (String(url).includes('/peppol/invalid-documents')) {
        return jsonResponse(200, {
          content: [
            {
              id: 'bad-1',
              companyId: 'co-99',
              customerName: 'Al Noor Supplies',
              documentType: 'INCOMING',
              errorType: 'VALIDATION_ERROR',
              errorMessage: 'Buyer VAT number is missing',
              createdTime: '2026-12-01T05:22:29.333Z',
            },
          ],
        });
      }
      return jsonResponse(500, { message: 'unexpected' });
    });

    const result = await adapter.getInvalidDocuments(context.runtime, {
      companyId: 'co-99',
      pageNumber: 0,
      pageSize: 20,
    });

    expect(result.ok).toBe(true);
    expect(result.pageNumber).toBe(0);
    expect(result.pageSize).toBe(20);
    expect(result.content).toHaveLength(1);
    expect(result.content[0]).toMatchObject({
      id: 'bad-1',
      customerName: 'Al Noor Supplies',
      errorType: 'VALIDATION_ERROR',
      errorMessage: 'Buyer VAT number is missing',
    });

    const call = fetchMock.mock.calls.find((row) =>
      String(row[0]).includes('/peppol/invalid-documents'),
    );
    expect(String(call?.[0])).toContain('companyId=co-99');
    expect(String(call?.[0])).toContain('pageNumber=0');
    expect(String(call?.[0])).toContain('pageSize=20');
  });

  it('requires companyId for invalid-documents', async () => {
    await expect(
      adapter.getInvalidDocuments(context.runtime, { companyId: '  ' }),
    ).rejects.toThrow(/companyId is required/);
  });

  it('fetches Peppol invoice MLS list via GET /peppol/invoice-mls-list', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith('/auth/login')) {
        return jsonResponse(200, loginBody);
      }
      if (String(url).includes('/peppol/invoice-mls-list')) {
        return jsonResponse(200, [
          {
            direction: 'INCOMING',
            mlsType: 'INVOICE_RESPONSE',
            responseType: 'ACCEPTANCE',
            receivedTime: '2026-12-01T05:23:13.533Z',
            errorLines: [
              {
                description: 'ok',
                responseCode: 'ACCEPTANCE',
                statusReasonCode: 'BUSINESS_RULE_VIOLATION_FATAL',
              },
            ],
          },
        ]);
      }
      return jsonResponse(500, { message: 'unexpected' });
    });

    const result = await adapter.getInvoiceMlsList(
      context.runtime,
      'inv-555',
      'co-99',
    );
    expect(result.ok).toBe(true);
    expect(result.items).toHaveLength(1);
    expect(result.items[0].responseType).toBe('ACCEPTANCE');
    expect(result.items[0].errorLines[0].statusReasonCode).toBe(
      'BUSINESS_RULE_VIOLATION_FATAL',
    );

    const call = fetchMock.mock.calls.find((row) =>
      String(row[0]).includes('/peppol/invoice-mls-list'),
    );
    expect(String(call?.[0])).toContain('companyId=co-99');
    expect(String(call?.[0])).toContain('invoiceId=inv-555');
  });

  it('fetches Peppol TDD MLS list via GET /peppol/tdd-mls-list', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith('/auth/login')) {
        return jsonResponse(200, loginBody);
      }
      if (String(url).includes('/peppol/tdd-mls-list')) {
        return jsonResponse(200, [
          {
            direction: 'INCOMING',
            mlsType: 'INVOICE_RESPONSE',
            responseType: 'ACCEPTANCE',
            receivedTime: '2026-12-01T06:18:25.043Z',
            errorLines: [],
          },
        ]);
      }
      return jsonResponse(500, { message: 'unexpected' });
    });

    const result = await adapter.getTddMlsList(
      context.runtime,
      'tdd-777',
      'co-99',
    );
    expect(result.ok).toBe(true);
    expect(result.items[0].mlsType).toBe('INVOICE_RESPONSE');

    const call = fetchMock.mock.calls.find((row) =>
      String(row[0]).includes('/peppol/tdd-mls-list'),
    );
    expect(String(call?.[0])).toContain('companyId=co-99');
    expect(String(call?.[0])).toContain('tddId=tdd-777');
  });

  it('falls back to legacy document-status path when companyId is unknown', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith('/auth/login')) {
        return jsonResponse(200, loginBody);
      }
      if (String(url).includes('/invoice/document-status/')) {
        return jsonResponse(200, {
          trackingId: 'trk-2',
          status: 'PROCESSING',
          companyId: 'co-learned',
          documentId: 'doc-2',
        });
      }
      return jsonResponse(500, { message: 'unexpected' });
    });

    const result = await adapter.getDocumentStatus(context.runtime, 'trk-2');
    expect(result.status).toBe('SUBMITTED');
    expect(result.companyId).toBe('co-learned');
    expect(result.invoiceId).toBe('doc-2');

    const statusCall = fetchMock.mock.calls.find((call) =>
      String(call[0]).includes('/invoice/document-status/'),
    );
    expect(statusCall?.[0]).toBe(
      'https://asp.example/invoice/document-status/trk-2',
    );
  });
});
