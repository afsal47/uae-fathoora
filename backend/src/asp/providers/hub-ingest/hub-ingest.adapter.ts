import { Injectable, Logger } from '@nestjs/common';
import {
  AspAdapterSetupProfile,
  AspConnectionTestResult,
  AspDeleteResult,
  AspDocumentStatusResult,
  AspInvalidDocumentsQuery,
  AspInvalidDocumentsResult,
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
import {
  ASP_SUBMISSION_STATUS,
  HUB_PROCESSING_STATUS,
  PEPPOL_DELIVERY_STATUS,
  TAX_REPORTING_STATUS,
} from '../../status/internal-status';
import { buildHubIngestSetupProfile } from './hub-ingest.defaults';

/**
 * Hub-only ingest fixture (no outbound ASP).
 *
 * Flow: source system → POST /invoices (hub) → AspConnection to HUB_INGEST →
 * invoice is accepted in the hub and never forwarded to an ASP.
 *
 * Enable with HUB_INGEST_ENABLED=true. Not for production ASP traffic.
 */
@Injectable()
export class HubIngestAdapter implements AspProviderAdapter {
  readonly provider = 'HUB_INGEST';
  private readonly logger = new Logger(HubIngestAdapter.name);
  private readonly statuses = new Map<
    string,
    AspDocumentStatusResult['status']
  >();

  getSetupProfile(): AspAdapterSetupProfile {
    return buildHubIngestSetupProfile();
  }

  async submitInvoice(
    context: AspSubmissionContext,
  ): Promise<AspSubmissionResult> {
    if (process.env.HUB_INGEST_ENABLED !== 'true') {
      throw new AspSubmissionError(
        'HUB_INGEST is a hub-local fixture. Set HUB_INGEST_ENABLED=true to accept source invoices in the hub only (no ASP), or point the connection at a real ASP.',
      );
    }

    const hubRef = `hub-ingest-${context.invoice.id}-${Date.now()}`;
    this.statuses.set(hubRef, 'ACCEPTED');

    this.logger.warn(
      `HUB_INGEST accepted source invoice ${context.invoice.invoiceNumber} in-hub only (not sent to ASP).`,
    );

    return {
      // Hub workflow terminal success for this fixture — NOT an EVATRA/ASP accept.
      status: 'ACCEPTED',
      aspMessageId: hubRef,
      aspReferenceId: hubRef,
      // No PINT / ASP payload — source → hub stop here.
      payload: {
        hubIngest: true,
        invoiceId: context.invoice.id,
        invoiceNumber: context.invoice.invoiceNumber,
        forwardedToAsp: false,
      },
      response: {
        provider: 'HUB_INGEST',
        hubLocal: true,
        forwardedToAsp: false,
        status: 'HUB_INGEST_ACCEPTED',
        hubReferenceId: hubRef,
      },
      normalized: {
        // Keep hub status and ASP submission status aligned (same value).
        hubStatus: 'ACCEPTED',
        hubProcessingStatus: HUB_PROCESSING_STATUS.RECEIVED,
        aspSubmissionStatus: ASP_SUBMISSION_STATUS.ACCEPTED,
        // No Peppol/tax path for hub-local ingest.
        peppolDeliveryStatus: PEPPOL_DELIVERY_STATUS.NOT_APPLICABLE,
        taxReportingStatus: TAX_REPORTING_STATUS.NOT_APPLICABLE,
        // Raw still identifies hub-local fixture (not EVATRA).
        providerStatusRaw: 'HUB_INGEST_ACCEPTED',
        providerResponseCode: '200',
        eventTimestamp: new Date(),
      },
    };
  }

  async getDocumentStatus(
    _runtime: AspRuntimeCredentials,
    trackingId: string,
    _companyId?: string,
  ): Promise<AspDocumentStatusResult> {
    if (process.env.HUB_INGEST_ENABLED !== 'true') {
      throw new AspSubmissionError(
        'HUB_INGEST is a hub-local fixture. Set HUB_INGEST_ENABLED=true.',
      );
    }

    const status = this.statuses.get(trackingId) ?? 'ACCEPTED';
    return {
      status,
      trackingId,
      message: 'HUB_INGEST hub-only status (not forwarded to ASP)',
      raw: {
        provider: 'HUB_INGEST',
        hubLocal: true,
        forwardedToAsp: false,
        status: 'HUB_INGEST_ACCEPTED',
        trackingId,
      },
      normalized: {
        hubStatus: status,
        hubProcessingStatus: HUB_PROCESSING_STATUS.RECEIVED,
        aspSubmissionStatus:
          status === 'ACCEPTED'
            ? ASP_SUBMISSION_STATUS.ACCEPTED
            : ASP_SUBMISSION_STATUS.PENDING,
        peppolDeliveryStatus: PEPPOL_DELIVERY_STATUS.NOT_APPLICABLE,
        taxReportingStatus: TAX_REPORTING_STATUS.NOT_APPLICABLE,
        providerStatusRaw: 'HUB_INGEST_ACCEPTED',
        eventTimestamp: new Date(),
      },
    };
  }

  async retryTddFailed(
    _runtime: AspRuntimeCredentials,
    _query: AspTddActionQuery,
  ): Promise<AspRetryResult> {
    throw new AspSubmissionError(
      'HUB_INGEST is hub-only ingest — Peppol TDD retry is not applicable.',
    );
  }

  async withdrawTdd(
    _runtime: AspRuntimeCredentials,
    _query: AspTddActionQuery,
  ): Promise<AspRetryResult> {
    throw new AspSubmissionError(
      'HUB_INGEST is hub-only ingest — Peppol TDD withdraw is not applicable.',
    );
  }

  async getTdd(
    _runtime: AspRuntimeCredentials,
    _invoiceId: string,
    _companyId: string,
  ): Promise<AspTddDetailResult> {
    throw new AspSubmissionError(
      'HUB_INGEST is hub-only ingest — Peppol TDD lookup is not applicable.',
    );
  }

  async getInvalidDocuments(
    _runtime: AspRuntimeCredentials,
    _query: AspInvalidDocumentsQuery,
  ): Promise<AspInvalidDocumentsResult> {
    throw new AspSubmissionError(
      'HUB_INGEST is hub-only ingest — Peppol invalid-documents lookup is not applicable.',
    );
  }

  async getInvoiceMlsList(
    _runtime: AspRuntimeCredentials,
    _invoiceId: string,
    _companyId: string,
  ): Promise<AspMlsListResult> {
    throw new AspSubmissionError(
      'HUB_INGEST is hub-only ingest — Peppol invoice MLS lookup is not applicable.',
    );
  }

  async getTddMlsList(
    _runtime: AspRuntimeCredentials,
    _tddId: string,
    _companyId: string,
  ): Promise<AspMlsListResult> {
    throw new AspSubmissionError(
      'HUB_INGEST is hub-only ingest — Peppol TDD MLS lookup is not applicable.',
    );
  }

  async deleteInvoice(
    _runtime: AspRuntimeCredentials,
    _documentId: string,
  ): Promise<AspDeleteResult> {
    throw new AspSubmissionError(
      'HUB_INGEST is hub-only ingest — ERP invoice delete is not applicable.',
    );
  }

  async deleteInvoices(
    _runtime: AspRuntimeCredentials,
    _documentIds: string[],
  ): Promise<AspDeleteResult> {
    throw new AspSubmissionError(
      'HUB_INGEST is hub-only ingest — ERP invoice delete is not applicable.',
    );
  }

  async testConnection(
    _runtime: AspRuntimeCredentials,
  ): Promise<AspConnectionTestResult> {
    if (process.env.HUB_INGEST_ENABLED !== 'true') {
      return {
        ok: false,
        message:
          'HUB_INGEST is hub-local only — set HUB_INGEST_ENABLED=true to enable.',
      };
    }
    return {
      ok: true,
      message:
        'HUB_INGEST enabled: source invoices are accepted in the hub only (no ASP).',
    };
  }
}
