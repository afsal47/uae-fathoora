import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { AspConnectionResolverService } from '../../asp-connection-resolver.service';
import { AspProviderResolverService } from '../../asp-provider-resolver.service';
import {
  AspDeleteResult,
  AspDocumentStatusResult,
  AspInvalidDocumentsResult,
  AspMlsItem,
  AspMlsListResult,
  AspRetryResult,
  AspRuntimeCredentials,
  AspTddDetailResult,
} from '../../asp.types';
import { EvatraAdapter } from './evatra.adapter';
import {
  buildHubTddSnapshot,
  mergeHubTddIntoAspResponse,
  readHubTddFromAspResponse,
  mapTddStatusToTaxReporting,
} from './evatra-tdd.util';

function isUuid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value.trim(),
    )
  );
}

/**
 * Hub-facing Evatra ASP actions (Swagger tag: Evatra).
 * Source systems call these Hub routes; this service talks to EvatraAdapter.
 */
@Injectable()
export class EvatraAspService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly aspConnectionResolver: AspConnectionResolverService,
    private readonly aspProviderResolver: AspProviderResolverService,
    private readonly evatraAdapter: EvatraAdapter,
  ) {}

  async syncStatus(
    integrationId: string,
    hubInvoiceId: number,
  ): Promise<AspDocumentStatusResult & { hubInvoiceId: number }> {
    const { runtime, invoice } = await this.resolveEvatraContext(
      integrationId,
      hubInvoiceId,
    );
    const trackingId =
      invoice.aspMessageId?.trim() || invoice.aspReferenceId?.trim() || '';
    if (!trackingId) {
      throw new BadRequestException(
        `Invoice ${hubInvoiceId} has no ASP trackingId. Submit first.`,
      );
    }
    const companyId = this.readAspCompanyId(invoice.aspResponse);
    const result = await this.evatraAdapter.getDocumentStatus(
      runtime,
      trackingId,
      companyId || undefined,
    );
    return { ...result, hubInvoiceId };
  }

  async getTdd(
    integrationId: string,
    hubInvoiceId: number,
  ): Promise<AspTddDetailResult & { hubInvoiceId: number }> {
    const { runtime, invoice } = await this.resolveEvatraContext(
      integrationId,
      hubInvoiceId,
    );
    const { invoiceId, companyId } = this.requireAspIds(invoice, hubInvoiceId);
    const result = await this.evatraAdapter.getTdd(
      runtime,
      invoiceId,
      companyId,
    );
    await this.persistTddSnapshot(invoice, result);
    return { ...result, hubInvoiceId };
  }

  async getInvoiceMls(
    integrationId: string,
    hubInvoiceId: number,
  ): Promise<AspMlsListResult & { hubInvoiceId: number }> {
    const { runtime, invoice } = await this.resolveEvatraContext(
      integrationId,
      hubInvoiceId,
    );
    const { invoiceId, companyId } = this.requireAspIds(invoice, hubInvoiceId);
    const result = await this.evatraAdapter.getInvoiceMlsList(
      runtime,
      invoiceId,
      companyId,
    );
    return { ...result, hubInvoiceId };
  }

  async getTddMls(
    integrationId: string,
    hubInvoiceId: number,
    tddId?: string,
  ): Promise<AspMlsListResult & { hubInvoiceId: number; tddId: string }> {
    const { runtime, invoice } = await this.resolveEvatraContext(
      integrationId,
      hubInvoiceId,
    );
    const { invoiceId, companyId } = this.requireAspIds(invoice, hubInvoiceId);
    let resolvedTddId = tddId?.trim() || '';
    if (!resolvedTddId) {
      const tdd = await this.evatraAdapter.getTdd(
        runtime,
        invoiceId,
        companyId,
      );
      resolvedTddId = tdd.tddId?.trim() || '';
    }
    if (!resolvedTddId) {
      throw new BadRequestException(
        `No tddId available for invoice ${hubInvoiceId}. Pass ?tddId= or ensure get-tdd returns one.`,
      );
    }
    const result = await this.evatraAdapter.getTddMlsList(
      runtime,
      resolvedTddId,
      companyId,
    );
    const previous = readHubTddFromAspResponse(invoice.aspResponse);
    const tddForSnapshot: AspTddDetailResult = {
      ok: true,
      tddId: resolvedTddId,
      status: previous?.status,
      invoiceInstanceIdentifier: previous?.invoiceInstanceIdentifier,
      tddInstanceIdentifier: previous?.tddInstanceIdentifier,
      message: previous?.lastError ?? undefined,
      raw: {},
    };
    await this.persistTddSnapshot(invoice, tddForSnapshot, result.items);
    return { ...result, hubInvoiceId, tddId: resolvedTddId };
  }

  async getInvalidDocuments(
    integrationId: string,
    hubInvoiceId: number,
    pageNumber?: number,
    pageSize?: number,
  ): Promise<AspInvalidDocumentsResult & { hubInvoiceId: number }> {
    const { runtime, invoice } = await this.resolveEvatraContext(
      integrationId,
      hubInvoiceId,
    );
    const companyId = this.readAspCompanyId(invoice.aspResponse);
    if (!companyId) {
      throw new BadRequestException(
        `Invoice ${hubInvoiceId} has no ASP companyId yet. Sync status first.`,
      );
    }
    const result = await this.evatraAdapter.getInvalidDocuments(runtime, {
      companyId,
      pageNumber,
      pageSize,
    });
    return { ...result, hubInvoiceId };
  }

  async deleteInvoice(
    integrationId: string,
    hubInvoiceId: number,
    documentId?: string,
  ): Promise<AspDeleteResult & { hubInvoiceId: number }> {
    const { runtime, invoice } = await this.resolveEvatraContext(
      integrationId,
      hubInvoiceId,
    );
    const id =
      documentId?.trim() || this.readAspInvoiceId(invoice.aspResponse) || '';
    if (!id) {
      throw new BadRequestException(
        `documentId is required (or store ASP documentId on invoice ${hubInvoiceId} via status sync).`,
      );
    }
    const result = await this.evatraAdapter.deleteInvoice(runtime, id);
    return { ...result, hubInvoiceId };
  }

  async deleteInvoices(
    integrationId: string,
    hubInvoiceId: number,
    documentIds: string[],
  ): Promise<AspDeleteResult & { hubInvoiceId: number }> {
    const { runtime } = await this.resolveEvatraContext(
      integrationId,
      hubInvoiceId,
    );
    const result = await this.evatraAdapter.deleteInvoices(
      runtime,
      documentIds,
    );
    return { ...result, hubInvoiceId };
  }

  async retryTdd(
    integrationId: string,
    hubInvoiceId: number,
    invalidInvoiceId?: string,
  ): Promise<AspRetryResult & { hubInvoiceId: number }> {
    const { runtime, invoice } = await this.resolveEvatraContext(
      integrationId,
      hubInvoiceId,
    );
    const companyId = this.readAspCompanyId(invoice.aspResponse);
    const invoiceId = this.readAspInvoiceId(invoice.aspResponse);
    const invalidId = invalidInvoiceId?.trim() || '';
    if (!companyId) {
      throw new BadRequestException(
        `Invoice ${hubInvoiceId} has no ASP companyId. Sync status first.`,
      );
    }
    if (!invoiceId && !invalidId) {
      throw new BadRequestException(
        `invoiceId or invalidInvoiceId is required for TDD retry on invoice ${hubInvoiceId}.`,
      );
    }
    const result = await this.evatraAdapter.retryTddFailed(runtime, {
      companyId,
      invoiceId: invoiceId || undefined,
      invalidInvoiceId: invalidId || undefined,
    });
    return { ...result, hubInvoiceId };
  }

  async withdrawTdd(
    integrationId: string,
    hubInvoiceId: number,
    invalidInvoiceId?: string,
  ): Promise<AspRetryResult & { hubInvoiceId: number }> {
    const { runtime, invoice } = await this.resolveEvatraContext(
      integrationId,
      hubInvoiceId,
    );
    const companyId = this.readAspCompanyId(invoice.aspResponse);
    const invoiceId = this.readAspInvoiceId(invoice.aspResponse);
    const invalidId = invalidInvoiceId?.trim() || '';
    if (!companyId) {
      throw new BadRequestException(
        `Invoice ${hubInvoiceId} has no ASP companyId. Sync status first.`,
      );
    }
    if (!invoiceId && !invalidId) {
      throw new BadRequestException(
        `invoiceId or invalidInvoiceId is required for TDD withdraw on invoice ${hubInvoiceId}.`,
      );
    }
    const result = await this.evatraAdapter.withdrawTdd(runtime, {
      companyId,
      invoiceId: invoiceId || undefined,
      invalidInvoiceId: invalidId || undefined,
    });
    return { ...result, hubInvoiceId };
  }

  private async resolveEvatraContext(
    integrationId: string,
    hubInvoiceId: number,
  ): Promise<{
    runtime: AspRuntimeCredentials;
    invoice: {
      id: number;
      aspMessageId: string | null;
      aspReferenceId: string | null;
      aspResponse: string | null;
      tenantId: string;
      legalEntityId: string | null;
      aspConnectionId: string | null;
      aspApiConfigVersionId: string | null;
      aspConnectionVersionId: string | null;
      tenant: {
        id: string;
        aspBaseUrl: string | null;
        aspApiKey: string | null;
        email: string | null;
        aspProvider: string | null;
        code: string;
      };
    };
  }> {
    const invoice = await this.prisma.invoice.findFirst({
      where: { id: hubInvoiceId, integrationId },
      include: {
        tenant: true,
        aspConnection: {
          include: { aspProvider: true, credentials: true },
        },
      },
    });
    if (!invoice) {
      throw new NotFoundException(
        `Invoice ${hubInvoiceId} was not found for this integration.`,
      );
    }

    let legalEntityId = invoice.legalEntityId ?? '';
    if (!legalEntityId) {
      legalEntityId =
        await this.aspConnectionResolver.resolveDefaultLegalEntityId(
          invoice.tenantId,
        );
    }

    const connection =
      invoice.aspConnection &&
      invoice.aspConnection.tenantId === invoice.tenantId
        ? invoice.aspConnection
        : await this.aspConnectionResolver.resolveForLegalEntity({
            tenantId: invoice.tenantId,
            legalEntityId,
            connectionId: invoice.aspConnectionId,
          });

    const runtime = await this.aspConnectionResolver.toRuntimeWithApiConfig(
      connection,
      invoice.tenant,
      {
        apiConfigVersionId: invoice.aspApiConfigVersionId,
        connectionVersionId: invoice.aspConnectionVersionId,
      },
    );

    const providerCode = runtime.providerCode.toUpperCase();
    if (providerCode !== 'EVATRA' && providerCode !== 'GENERIC') {
      throw new BadRequestException(
        `Invoice ${hubInvoiceId} is on ASP provider ${providerCode}, not EVATRA.`,
      );
    }

    // Ensure registered Evatra adapter (GENERIC aliases to Evatra).
    this.aspProviderResolver.resolve(providerCode, {
      adapterMode: (connection.aspProvider as { adapterMode?: string })
        .adapterMode,
    });

    return { runtime, invoice };
  }

  /**
   * Persist TDD snapshot on the Hub invoice and align taxReportingStatus.
   * COMPLETED hub status does not imply tax success — tax follows TDD.
   */
  private async persistTddSnapshot(
    invoice: {
      id: number;
      aspResponse: string | null;
      taxReportingStatus?: string | null;
      providerErrorMessage?: string | null;
    },
    tdd: AspTddDetailResult,
    mlsItems?: AspMlsItem[],
  ): Promise<void> {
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
        ...(taxReportingStatus
          ? { taxReportingStatus }
          : {}),
        ...(snapshot.lastError
          ? { providerErrorMessage: snapshot.lastError.slice(0, 2000) }
          : {}),
      },
    });
  }

  private requireAspIds(
    invoice: { id: number; aspResponse: string | null },
    hubInvoiceId: number,
  ): { invoiceId: string; companyId: string } {
    const invoiceId = this.readAspInvoiceId(invoice.aspResponse);
    const companyId = this.readAspCompanyId(invoice.aspResponse);
    if (!invoiceId || !companyId) {
      throw new BadRequestException(
        `Invoice ${hubInvoiceId} is missing ASP invoiceId/companyId. Call Evatra status sync first.`,
      );
    }
    return { invoiceId, companyId };
  }

  private readAspCompanyId(raw?: string | null): string {
    if (!raw?.trim()) return '';
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const value = parsed.companyId ?? parsed.company_id ?? parsed.compId;
      return typeof value === 'string' && value.trim() ? value.trim() : '';
    } catch {
      return '';
    }
  }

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
      if (isUuid(direct)) return direct.trim();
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
          if (isUuid(value)) return value.trim();
        }
      }
      return '';
    } catch {
      return '';
    }
  }
}
