import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AspAdapterSetupProfile,
  AspConnectionTestResult,
  AspDeleteItemResult,
  AspDeleteResult,
  AspDocumentStatusResult,
  AspInvalidDocumentItem,
  AspInvalidDocumentsQuery,
  AspInvalidDocumentsResult,
  AspMlsErrorLine,
  AspMlsItem,
  AspMlsListResult,
  AspProviderAdapter,
  AspRetryResult,
  AspRuntimeCredentials,
  AspSubmissionContext,
  AspSubmissionError,
  AspSubmissionResult,
  AspTddActionQuery,
  AspTddDetailResult,
} from '../../asp.types';
import { EvatraAuthService } from './evatra-auth.service';
import { buildEvatraSetupProfile } from './evatra.defaults';
import { EvatraRequestMapper } from './evatra-request.mapper';
import { EvatraResponseMapper } from './evatra-response.mapper';
import { EvatraStatusMapper } from './evatra-status.mapper';

/**
 * EVATRA ASP integration.
 * Host, paths, R-Auth shape, and status parsing live here.
 * Admin connections only store tenant apiKey + portal email.
 */
@Injectable()
export class EvatraAdapter implements AspProviderAdapter {
  readonly provider = 'EVATRA';
  private readonly logger = new Logger(EvatraAdapter.name);

  constructor(
    private readonly config: ConfigService,
    private readonly auth: EvatraAuthService,
    private readonly requestMapper: EvatraRequestMapper,
    private readonly responseMapper: EvatraResponseMapper,
    private readonly statusMapper: EvatraStatusMapper,
  ) {}

  getSetupProfile(): AspAdapterSetupProfile {
    return buildEvatraSetupProfile(this.config);
  }

  async submitInvoice(
    context: AspSubmissionContext,
  ): Promise<AspSubmissionResult> {
    const runtime = context.runtime;
    const submitUrl = runtime.submitUrl;
    const built = this.requestMapper.buildSubmitBody(context);

    this.logger.log(
      `Submitting invoice ${context.invoice.invoiceNumber} to EVATRA at ${submitUrl}`,
    );

    // Obtain JWT first so login timeouts are non-ambiguous (invoice body not sent).
    let token = await this.auth.getJwt(runtime, false);
    let posted = await this.auth.postJson(
      submitUrl,
      built.requestBody,
      { 'R-Auth': token.jwt },
      runtime.timeoutMs,
    );
    if (posted.response.status === 401 && token.fromCache) {
      this.auth.clear(runtime);
      token = await this.auth.getJwt(runtime, true);
      posted = await this.auth.postJson(
        submitUrl,
        built.requestBody,
        { 'R-Auth': token.jwt },
        runtime.timeoutMs,
      );
    }
    const response = posted.response;
    const body = posted.body;
    const payload = {
      json: built.pintPayload,
      xml: built.pintXml,
    } as unknown as Record<string, unknown>;

    if (!response.ok) {
      const errorMessage = this.auth.formatHttpError(
        submitUrl,
        response.status,
        body,
      );

      if (response.status === 422 && body.rejectionReason) {
        return this.responseMapper.mapSubmitResponse(
          body,
          response.status,
          payload,
        );
      }

      this.logger.error(errorMessage);
      throw new AspSubmissionError(errorMessage, body);
    }

    return this.responseMapper.mapSubmitResponse(
      body,
      response.status,
      payload,
    );
  }

  async getDocumentStatus(
    runtime: AspRuntimeCredentials,
    trackingId: string,
    companyId?: string,
  ): Promise<AspDocumentStatusResult> {
    const id = trackingId.trim();
    if (!id) {
      throw new BadRequestException(
        'trackingId is required to poll ASP document status.',
      );
    }

    const company =
      companyId?.trim() || runtime.credentials.companyId?.trim() || '';
    const statusUrl = this.buildDocumentStatusUrl(runtime, id, company);

    this.logger.log(
      `Polling EVATRA document status for trackingId=${id}` +
        (company ? ` companyId=${company}` : '') +
        ` at ${statusUrl}`,
    );

    const fetched = await this.auth.authorizedGet(runtime, statusUrl);
    if (!fetched.response.ok) {
      const errorMessage = this.auth.formatHttpError(
        statusUrl,
        fetched.response.status,
        fetched.body,
      );
      this.logger.error(errorMessage);
      throw new AspSubmissionError(errorMessage, fetched.body);
    }

    const mapped = this.statusMapper.mapDocumentStatus(fetched.body);
    return {
      status: mapped.status,
      trackingId:
        this.responseMapper.readId(fetched.body, [
          'trackingId',
          'uuid',
          'aspMessageId',
        ]) || id,
      invoiceId: this.statusMapper.readAspInvoiceId(fetched.body),
      companyId:
        this.responseMapper.readId(fetched.body, [
          'companyId',
          'company_id',
          'compId',
        ]) ||
        company ||
        undefined,
      message:
        mapped.message ??
        this.responseMapper.optionalString(fetched.body.message) ??
        this.responseMapper.optionalString(fetched.body.processStatus) ??
        this.responseMapper.optionalString(fetched.body.status),
      rejectionReason: mapped.rejectionReason,
      raw: fetched.body,
      normalized: mapped.normalized,
    };
  }

  /**
   * Prefer GET /invoice/get-document-status-by-tracking?companyId&trackingId when
   * companyId is known. Fall back to GET /invoice/document-status/{trackingId}.
   * Adapter-owned statusPathTemplate (path or query style).
   */
  private buildDocumentStatusUrl(
    runtime: AspRuntimeCredentials,
    trackingId: string,
    companyId: string,
  ): string {
    const template =
      runtime.statusPathTemplate || '/invoice/get-document-status-by-tracking';
    const isPathStyle = template.includes('{trackingId}');
    const isByTrackingQuery =
      !isPathStyle &&
      (template.includes('get-document-status-by-tracking') ||
        template.includes('{companyId}') ||
        /tracking/i.test(template));

    if (isPathStyle) {
      const path = template.replace(
        '{trackingId}',
        encodeURIComponent(trackingId),
      );
      return new URL(path, runtime.origin).toString();
    }

    if (isByTrackingQuery) {
      if (!companyId) {
        // First poll often has trackingId only — use legacy path until companyId is learned.
        const legacy = `/invoice/document-status/${encodeURIComponent(trackingId)}`;
        return new URL(legacy, runtime.origin).toString();
      }
      const path = template
        .replace('{companyId}', encodeURIComponent(companyId))
        .replace(/\{trackingId\}/g, encodeURIComponent(trackingId));
      const statusUrl = new URL(path, runtime.origin);
      if (!statusUrl.searchParams.has('companyId')) {
        statusUrl.searchParams.set('companyId', companyId);
      }
      if (!statusUrl.searchParams.has('trackingId')) {
        statusUrl.searchParams.set('trackingId', trackingId);
      }
      return statusUrl.toString();
    }

    // Unknown custom path: append trackingId as final segment (legacy behaviour).
    const path = `${template.replace(/\/$/, '')}/${encodeURIComponent(trackingId)}`;
    return new URL(path, runtime.origin).toString();
  }

  async retryTddFailed(
    runtime: AspRuntimeCredentials,
    query: AspTddActionQuery,
  ): Promise<AspRetryResult> {
    return this.postTddAction(
      runtime,
      runtime.retryTddPath || '/peppol/tdd/retry-failed',
      query,
      'retry',
    );
  }

  async withdrawTdd(
    runtime: AspRuntimeCredentials,
    query: AspTddActionQuery,
  ): Promise<AspRetryResult> {
    return this.postTddAction(
      runtime,
      runtime.withdrawTddPath || '/peppol/tdd/withdraw',
      query,
      'withdraw',
    );
  }

  private async postTddAction(
    runtime: AspRuntimeCredentials,
    path: string,
    query: AspTddActionQuery,
    action: 'retry' | 'withdraw',
  ): Promise<AspRetryResult> {
    const aspCompanyId = query.companyId?.trim() ?? '';
    if (!aspCompanyId) {
      throw new BadRequestException(
        `companyId is required to ${action} a Peppol TDD.`,
      );
    }
    const aspInvoiceId = query.invoiceId?.trim() || '';
    const aspInvalidInvoiceId = query.invalidInvoiceId?.trim() || '';
    if (!aspInvoiceId && !aspInvalidInvoiceId) {
      throw new BadRequestException(
        `invoiceId or invalidInvoiceId is required to ${action} a Peppol TDD.`,
      );
    }

    const actionUrl = new URL(path, runtime.origin);
    actionUrl.searchParams.set('companyId', aspCompanyId);
    if (aspInvoiceId) {
      actionUrl.searchParams.set('invoiceId', aspInvoiceId);
    }
    if (aspInvalidInvoiceId) {
      actionUrl.searchParams.set('invalidInvoiceId', aspInvalidInvoiceId);
    }
    const actionUrlText = actionUrl.toString();
    this.logger.log(
      `${action === 'retry' ? 'Retrying' : 'Withdrawing'} EVATRA TDD` +
        (aspInvoiceId ? ` invoiceId=${aspInvoiceId}` : '') +
        (aspInvalidInvoiceId
          ? ` invalidInvoiceId=${aspInvalidInvoiceId}`
          : '') +
        ` (companyId=${aspCompanyId}) at ${actionUrlText}`,
    );

    const body: Record<string, unknown> = { companyId: aspCompanyId };
    if (aspInvoiceId) body.invoiceId = aspInvoiceId;
    if (aspInvalidInvoiceId) body.invalidInvoiceId = aspInvalidInvoiceId;

    const posted = await this.auth.authorizedPost(runtime, actionUrlText, body);
    if (!posted.response.ok) {
      const errorMessage = this.auth.formatHttpError(
        actionUrlText,
        posted.response.status,
        posted.body,
      );
      this.logger.error(errorMessage);
      throw new AspSubmissionError(errorMessage, posted.body);
    }

    const target = aspInvoiceId || aspInvalidInvoiceId;
    return {
      ok: true,
      message:
        this.responseMapper.optionalString(posted.body.message) ??
        (typeof posted.body.raw === 'string' && posted.body.raw.trim()
          ? posted.body.raw.trim()
          : `TDD ${action} accepted for ${target}.`),
      raw: posted.body,
    };
  }

  /**
   * Fetch Peppol TDD detail via GET /peppol/get-tdd?companyId&invoiceId.
   * Use ASP invoice UUID + companyId from document-status (not trackingId).
   */
  async getTdd(
    runtime: AspRuntimeCredentials,
    invoiceId: string,
    companyId: string,
  ): Promise<AspTddDetailResult> {
    const aspInvoiceId = invoiceId.trim();
    if (!aspInvoiceId) {
      throw new BadRequestException(
        'invoiceId is required to fetch Peppol TDD detail (ASP invoice UUID from document-status).',
      );
    }
    const aspCompanyId = companyId.trim();
    if (!aspCompanyId) {
      throw new BadRequestException(
        'companyId is required to fetch Peppol TDD detail (ASP company id from document-status).',
      );
    }

    const getTddPath = runtime.getTddPath || '/peppol/get-tdd';
    const tddUrl = new URL(getTddPath, runtime.origin);
    tddUrl.searchParams.set('companyId', aspCompanyId);
    tddUrl.searchParams.set('invoiceId', aspInvoiceId);
    const tddUrlText = tddUrl.toString();
    this.logger.log(
      `Fetching EVATRA Peppol TDD for invoiceId=${aspInvoiceId} (companyId=${aspCompanyId}) at ${tddUrlText}`,
    );

    const fetched = await this.auth.authorizedGet(runtime, tddUrlText);
    if (!fetched.response.ok) {
      const errorMessage = this.auth.formatHttpError(
        tddUrlText,
        fetched.response.status,
        fetched.body,
      );
      this.logger.error(errorMessage);
      throw new AspSubmissionError(errorMessage, fetched.body);
    }

    return {
      ok: true,
      tddId: this.responseMapper.readId(fetched.body, ['tddId', 'tdd_id']),
      status: this.responseMapper.optionalString(fetched.body.status),
      role: this.responseMapper.optionalString(fetched.body.role),
      country: this.responseMapper.optionalString(fetched.body.country),
      documentType: this.responseMapper.optionalString(
        fetched.body.documentType,
      ),
      documentScope: this.responseMapper.optionalString(
        fetched.body.documentScope,
      ),
      invoiceInstanceIdentifier: this.responseMapper.optionalString(
        fetched.body.invoiceInstanceIdentifier,
      ),
      tddInstanceIdentifier: this.responseMapper.optionalString(
        fetched.body.tddInstanceIdentifier,
      ),
      taxExclusiveAmount: this.readOptionalNumber(
        fetched.body.taxExclusiveAmount,
      ),
      totalAmount: this.readOptionalNumber(fetched.body.totalAmount),
      createdDate: this.responseMapper.optionalString(fetched.body.createdDate),
      updateDate: this.responseMapper.optionalString(fetched.body.updateDate),
      xmlBase64: this.responseMapper.optionalString(fetched.body.xmlBase64),
      message:
        this.responseMapper.optionalString(fetched.body.message) ??
        `Peppol TDD detail retrieved for invoiceId ${aspInvoiceId}.`,
      raw: fetched.body,
    };
  }

  private readOptionalNumber(value: unknown): number | undefined {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === 'string' && value.trim()) {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
    return undefined;
  }

  /**
   * List Peppol invalid documents via GET /peppol/invalid-documents.
   * companyId is required; pageNumber defaults to 0, pageSize defaults to 20.
   */
  async getInvalidDocuments(
    runtime: AspRuntimeCredentials,
    query: AspInvalidDocumentsQuery,
  ): Promise<AspInvalidDocumentsResult> {
    const companyId = query.companyId?.trim() ?? '';
    if (!companyId) {
      throw new BadRequestException(
        'companyId is required to list Peppol invalid documents.',
      );
    }

    const pageNumber = this.normalizePageNumber(query.pageNumber);
    const pageSize = this.normalizePageSize(query.pageSize);

    const path = runtime.invalidDocumentsPath || '/peppol/invalid-documents';
    const url = new URL(path, runtime.origin);
    url.searchParams.set('companyId', companyId);
    url.searchParams.set('pageNumber', String(pageNumber));
    url.searchParams.set('pageSize', String(pageSize));
    const urlText = url.toString();

    this.logger.log(
      `Fetching EVATRA Peppol invalid documents for companyId=${companyId} (page=${pageNumber}, size=${pageSize}) at ${urlText}`,
    );

    const fetched = await this.auth.authorizedGet(runtime, urlText);
    if (!fetched.response.ok) {
      const errorMessage = this.auth.formatHttpError(
        urlText,
        fetched.response.status,
        fetched.body,
      );
      this.logger.error(errorMessage);
      throw new AspSubmissionError(errorMessage, fetched.body);
    }

    const content = this.mapInvalidDocuments(fetched.body);
    return {
      ok: true,
      pageNumber,
      pageSize,
      content,
      message:
        this.responseMapper.optionalString(fetched.body.message) ??
        `Retrieved ${content.length} invalid Peppol document(s).`,
      raw: fetched.body,
    };
  }

  private normalizePageNumber(value: unknown): number {
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      return Math.trunc(value);
    }
    if (typeof value === 'string' && value.trim()) {
      const parsed = Number(value);
      if (Number.isFinite(parsed) && parsed >= 0) {
        return Math.trunc(parsed);
      }
    }
    return 0;
  }

  private normalizePageSize(value: unknown): number {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      return Math.min(Math.trunc(value), 100);
    }
    if (typeof value === 'string' && value.trim()) {
      const parsed = Number(value);
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.min(Math.trunc(parsed), 100);
      }
    }
    return 20;
  }

  /**
   * Peppol MLS replies for an invoice via GET /peppol/invoice-mls-list.
   */
  async getInvoiceMlsList(
    runtime: AspRuntimeCredentials,
    invoiceId: string,
    companyId: string,
  ): Promise<AspMlsListResult> {
    const aspInvoiceId = invoiceId.trim();
    if (!aspInvoiceId) {
      throw new BadRequestException(
        'invoiceId is required to fetch Peppol invoice MLS list.',
      );
    }
    const aspCompanyId = companyId.trim();
    if (!aspCompanyId) {
      throw new BadRequestException(
        'companyId is required to fetch Peppol invoice MLS list.',
      );
    }

    const path = runtime.invoiceMlsListPath || '/peppol/invoice-mls-list';
    const url = new URL(path, runtime.origin);
    url.searchParams.set('companyId', aspCompanyId);
    url.searchParams.set('invoiceId', aspInvoiceId);
    const urlText = url.toString();
    this.logger.log(
      `Fetching EVATRA Peppol invoice MLS for invoiceId=${aspInvoiceId} (companyId=${aspCompanyId}) at ${urlText}`,
    );

    const fetched = await this.auth.authorizedGet(runtime, urlText);
    if (!fetched.response.ok) {
      const errorMessage = this.auth.formatHttpError(
        urlText,
        fetched.response.status,
        fetched.body,
      );
      this.logger.error(errorMessage);
      throw new AspSubmissionError(errorMessage, fetched.body);
    }

    const items = this.mapMlsItems(fetched.body);
    return {
      ok: true,
      items,
      message:
        this.responseMapper.optionalString(fetched.body.message) ??
        `Retrieved ${items.length} Peppol MLS item(s) for invoice.`,
      raw: Array.isArray(fetched.body.content)
        ? fetched.body.content
        : fetched.body,
    };
  }

  /**
   * Peppol MLS replies for a TDD via GET /peppol/tdd-mls-list.
   */
  async getTddMlsList(
    runtime: AspRuntimeCredentials,
    tddId: string,
    companyId: string,
  ): Promise<AspMlsListResult> {
    const aspTddId = tddId.trim();
    if (!aspTddId) {
      throw new BadRequestException(
        'tddId is required to fetch Peppol TDD MLS list.',
      );
    }
    const aspCompanyId = companyId.trim();
    if (!aspCompanyId) {
      throw new BadRequestException(
        'companyId is required to fetch Peppol TDD MLS list.',
      );
    }

    const path = runtime.tddMlsListPath || '/peppol/tdd-mls-list';
    const url = new URL(path, runtime.origin);
    url.searchParams.set('companyId', aspCompanyId);
    url.searchParams.set('tddId', aspTddId);
    const urlText = url.toString();
    this.logger.log(
      `Fetching EVATRA Peppol TDD MLS for tddId=${aspTddId} (companyId=${aspCompanyId}) at ${urlText}`,
    );

    const fetched = await this.auth.authorizedGet(runtime, urlText);
    if (!fetched.response.ok) {
      const errorMessage = this.auth.formatHttpError(
        urlText,
        fetched.response.status,
        fetched.body,
      );
      this.logger.error(errorMessage);
      throw new AspSubmissionError(errorMessage, fetched.body);
    }

    const items = this.mapMlsItems(fetched.body);
    return {
      ok: true,
      items,
      message:
        this.responseMapper.optionalString(fetched.body.message) ??
        `Retrieved ${items.length} Peppol MLS item(s) for TDD.`,
      raw: Array.isArray(fetched.body.content)
        ? fetched.body.content
        : fetched.body,
    };
  }

  private mapMlsItems(body: Record<string, unknown>): AspMlsItem[] {
    const rows = Array.isArray(body.content)
      ? body.content
      : Array.isArray(body.items)
        ? body.items
        : [];

    return rows
      .filter(
        (row): row is Record<string, unknown> =>
          !!row && typeof row === 'object' && !Array.isArray(row),
      )
      .map((row) => ({
        direction: this.responseMapper.optionalString(row.direction),
        mlsType: this.responseMapper.optionalString(row.mlsType),
        responseType: this.responseMapper.optionalString(row.responseType),
        receivedTime: this.responseMapper.optionalString(row.receivedTime),
        errorLines: this.mapMlsErrorLines(row.errorLines),
        raw: row,
      }));
  }

  private mapMlsErrorLines(value: unknown): AspMlsErrorLine[] {
    if (!Array.isArray(value)) {
      return [];
    }
    return value
      .filter(
        (row): row is Record<string, unknown> =>
          !!row && typeof row === 'object' && !Array.isArray(row),
      )
      .map((row) => ({
        description: this.responseMapper.optionalString(row.description),
        errorField: this.responseMapper.optionalString(row.errorField),
        responseCode: this.responseMapper.optionalString(row.responseCode),
        statusReasonCode: this.responseMapper.optionalString(
          row.statusReasonCode,
        ),
        raw: row,
      }));
  }

  private mapInvalidDocuments(
    body: Record<string, unknown>,
  ): AspInvalidDocumentItem[] {
    const rows = Array.isArray(body.content)
      ? body.content
      : Array.isArray(body)
        ? body
        : [];

    return rows
      .filter(
        (row): row is Record<string, unknown> =>
          !!row && typeof row === 'object' && !Array.isArray(row),
      )
      .map((row) => ({
        id: this.responseMapper.readId(row, [
          'id',
          'documentId',
          'document_id',
        ]),
        companyId: this.responseMapper.readId(row, [
          'companyId',
          'company_id',
          'compId',
        ]),
        documentType: this.responseMapper.optionalString(row.documentType),
        customerName: this.responseMapper.optionalString(row.customerName),
        customerVAT: this.responseMapper.optionalString(row.customerVAT),
        currency: this.responseMapper.optionalString(row.currency),
        allowanceTotalAmount: this.readOptionalNumber(row.allowanceTotalAmount),
        errorType: this.responseMapper.optionalString(row.errorType),
        errorMessage: this.responseMapper.optionalString(row.errorMessage),
        governmentStatus: this.responseMapper.optionalString(
          row.governmentStatus,
        ),
        instanceIdentifier: this.responseMapper.optionalString(
          row.instanceIdentifier,
        ),
        createdTime: this.responseMapper.optionalString(row.createdTime),
        raw: row,
      }));
  }

  /**
   * Delete one unsent ERP invoice via DELETE /invoice/erp/{documentId}.
   * Business refusals (already sent / in progress) may arrive as HTTP 200 or 409
   * with status REFUSED — those are returned, not thrown.
   */
  async deleteInvoice(
    runtime: AspRuntimeCredentials,
    documentId: string,
  ): Promise<AspDeleteResult> {
    const id = documentId.trim();
    if (!id) {
      throw new BadRequestException(
        'documentId is required to delete an ERP invoice (ASP document UUID from send-document).',
      );
    }

    const template = runtime.invoiceDeletePath || '/invoice/erp/{documentId}';
    const path = template.includes('{documentId}')
      ? template.replace('{documentId}', encodeURIComponent(id))
      : `${template.replace(/\/$/, '')}/${encodeURIComponent(id)}`;
    const deleteUrl = new URL(path, runtime.origin).toString();

    this.logger.log(
      `Deleting EVATRA ERP invoice documentId=${id} at ${deleteUrl}`,
    );

    const deleted = await this.auth.authorizedDelete(runtime, deleteUrl);
    const item = this.mapDeleteItem(deleted.body, id);

    // 409 = business refusal (already sent / in progress); surface as REFUSED.
    if (deleted.response.ok || deleted.response.status === 409) {
      const refused = this.isDeleteRefused(item.status) ? 1 : 0;
      const deletedCount = refused ? 0 : 1;
      return {
        ok: deletedCount === 1,
        deleted: deletedCount,
        refused,
        results: [item],
        message:
          item.message ??
          (deletedCount === 1
            ? `Invoice ${id} deleted.`
            : `Invoice ${id} could not be deleted.`),
        raw: deleted.body,
      };
    }

    const errorMessage = this.auth.formatHttpError(
      deleteUrl,
      deleted.response.status,
      deleted.body,
    );
    this.logger.error(errorMessage);
    throw new AspSubmissionError(errorMessage, deleted.body);
  }

  /**
   * Delete several unsent ERP invoices via POST /invoice/erp/delete (at most 100).
   * Evatra always returns 200 with per-document results; one failure does not stop others.
   */
  async deleteInvoices(
    runtime: AspRuntimeCredentials,
    documentIds: string[],
  ): Promise<AspDeleteResult> {
    const ids = [
      ...new Set(
        documentIds
          .map((id) => (typeof id === 'string' ? id.trim() : ''))
          .filter(Boolean),
      ),
    ];
    if (!ids.length) {
      throw new BadRequestException(
        'documentIds is required and must contain at least one ASP document UUID.',
      );
    }
    if (ids.length > 100) {
      throw new BadRequestException(
        'documentIds cannot contain more than 100 ids (Evatra ERP bulk delete limit).',
      );
    }

    const bulkPath = runtime.invoiceDeleteBulkPath || '/invoice/erp/delete';
    const bulkUrl = new URL(bulkPath, runtime.origin).toString();
    this.logger.log(
      `Bulk-deleting ${ids.length} EVATRA ERP invoice(s) at ${bulkUrl}`,
    );

    const posted = await this.auth.authorizedPost(runtime, bulkUrl, {
      documentIds: ids,
    });
    if (!posted.response.ok) {
      const errorMessage = this.auth.formatHttpError(
        bulkUrl,
        posted.response.status,
        posted.body,
      );
      this.logger.error(errorMessage);
      throw new AspSubmissionError(errorMessage, posted.body);
    }

    const results = this.mapBulkDeleteResults(posted.body, ids);
    const deleted =
      this.readCount(posted.body.deleted) ??
      results.filter((r) => !this.isDeleteRefused(r.status)).length;
    const refused =
      this.readCount(posted.body.refused) ??
      results.filter((r) => this.isDeleteRefused(r.status)).length;

    return {
      ok: refused === 0 && deleted > 0,
      deleted,
      refused,
      results,
      message:
        this.responseMapper.optionalString(posted.body.message) ??
        `Deleted ${deleted}, refused ${refused}.`,
      raw: posted.body,
    };
  }

  private mapBulkDeleteResults(
    body: Record<string, unknown>,
    requestedIds: string[],
  ): AspDeleteItemResult[] {
    const rawResults = body.results;
    if (Array.isArray(rawResults)) {
      return rawResults.map((row, index) => {
        const record =
          row && typeof row === 'object' && !Array.isArray(row)
            ? (row as Record<string, unknown>)
            : {};
        const fallbackId = requestedIds[index] ?? '';
        return this.mapDeleteItem(record, fallbackId);
      });
    }
    return requestedIds.map((id) => this.mapDeleteItem(body, id));
  }

  private mapDeleteItem(
    body: Record<string, unknown>,
    fallbackDocumentId: string,
  ): AspDeleteItemResult {
    const documentId =
      this.responseMapper.readId(body, [
        'documentId',
        'document_id',
        'invoiceId',
        'invoice_id',
      ]) || fallbackDocumentId;
    const status =
      this.responseMapper.optionalString(body.status)?.toUpperCase() ||
      'UNKNOWN';
    const errorCode = this.responseMapper.optionalString(body.errorCode);
    const message = this.responseMapper.optionalString(body.message);
    const currentStatus = this.responseMapper.optionalString(
      body.currentStatus,
    );
    const contentPreserved =
      typeof body.contentPreserved === 'boolean'
        ? body.contentPreserved
        : undefined;

    return {
      documentId,
      status,
      errorCode,
      message,
      contentPreserved,
      currentStatus,
    };
  }

  private isDeleteRefused(status: string): boolean {
    const normalized = status.trim().toUpperCase();
    return normalized === 'REFUSED' || normalized === 'FAILED';
  }

  private readCount(value: unknown): number | undefined {
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      return Math.trunc(value);
    }
    if (typeof value === 'string' && value.trim()) {
      const parsed = Number(value);
      if (Number.isFinite(parsed) && parsed >= 0) {
        return Math.trunc(parsed);
      }
    }
    return undefined;
  }

  async testConnection(
    runtime: AspRuntimeCredentials,
  ): Promise<AspConnectionTestResult> {
    try {
      await this.auth.getJwt(runtime, true);
      return {
        ok: true,
        message: 'EVATRA login succeeded (R-Auth token obtained).',
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        message,
        raw:
          error instanceof AspSubmissionError ? error.responseBody : undefined,
      };
    }
  }
}
