import {
  AspConnection,
  AspCredential,
  AspProvider,
  AspProviderApiConfig,
  Integration,
  Invoice,
  InvoiceLine,
  LegalEntity,
  Tenant,
} from '@prisma/client';
import { InvoiceStatus } from '../invoices/invoice.constants';
import { CreateInvoiceDto } from '../invoices/dto/create-invoice.dto';
import { NormalizedAspLifecycle } from './status/internal-status';

export type InvoiceWithRelations = Invoice & {
  tenant: Tenant;
  integration: Integration;
  lines: InvoiceLine[];
  legalEntity?: LegalEntity | null;
  aspConnection?:
    | (AspConnection & {
        aspProvider?: AspProvider;
        credentials?: AspCredential[];
      })
    | null;
};

/** Frozen, secret-free integration settings for audit / invoice pins. */
export type AspIntegrationRuntimeConfig = {
  apiConfigId: string;
  /** Immutable version row id when available. */
  apiConfigVersionId?: string | null;
  configVersion: number;
  adapterMode: 'CUSTOM';
  httpMethod: string;
  authType: string;
  authConfig: Record<string, unknown>;
  contentType: string;
  /** Status poll HTTP method (default GET). */
  statusHttpMethod: string;
  statusContentType: string;
  retryMaxAttempts: number;
  retryBackoffMs: number;
  headerMappings: unknown[];
  statusHeaderMappings: unknown[];
  requestMapping: Record<string, unknown>;
  statusRequestMapping: Record<string, unknown>;
  responseMapping: Record<string, unknown>;
  /** Sanitized snapshot persisted on the invoice at submit time. */
  snapshot: Record<string, unknown>;
};

/** Decrypted runtime connection used only inside adapters — never return to API. */
export type AspRuntimeCredentials = {
  connectionId: string;
  tenantId: string;
  legalEntityId: string;
  providerCode: string;
  environment: string;
  origin: string;
  submitUrl: string;
  loginPath: string;
  statusPathTemplate: string;
  retryTddPath: string;
  /** GET /peppol/get-tdd — Peppol TDD detail for an ASP invoice. */
  getTddPath: string;
  /** POST /peppol/tdd/withdraw — cancel a failed Peppol TDD. */
  withdrawTddPath: string;
  /** GET /peppol/invalid-documents — paginated Peppol invalid-document inbox. */
  invalidDocumentsPath: string;
  /** GET /peppol/invoice-mls-list — Peppol MLS replies for an invoice. */
  invoiceMlsListPath: string;
  /** GET /peppol/tdd-mls-list — Peppol MLS replies for a TDD. */
  tddMlsListPath: string;
  /** DELETE /invoice/erp/{documentId} — single unsent ERP invoice. */
  invoiceDeletePath: string;
  /** POST /invoice/erp/delete — bulk unsent ERP invoices (≤100). */
  invoiceDeleteBulkPath: string;
  timeoutMs: number;
  credentials: Record<string, string>;
  /** Present when API config was loaded; used for history / audit pins. */
  integrationConfig?: AspIntegrationRuntimeConfig;
  /** Immutable connection version pin (audit / in-flight consistency). */
  connectionVersionId?: string | null;
};

/** Context needed to build PINT AE (no ASP runtime required). */
export type PintBuildContext = {
  tenant: Tenant;
  integration: Integration;
  invoice: InvoiceWithRelations;
  createInvoiceDto?: CreateInvoiceDto;
};

export type AspSubmissionContext = PintBuildContext & {
  runtime: AspRuntimeCredentials;
  legalEntity?: LegalEntity | null;
};

export type AspSubmissionResult = {
  status: Extract<InvoiceStatus, 'SUBMITTED' | 'ACCEPTED' | 'REJECTED'>;
  aspMessageId: string;
  aspReferenceId: string;
  payload: Record<string, unknown>;
  response: Record<string, unknown>;
  rejectionReason?: string;
  normalized?: NormalizedAspLifecycle;
};

export type AspDocumentStatusResult = {
  status: Extract<
    InvoiceStatus,
    | 'SUBMITTED'
    | 'ACCEPTED'
    | 'COMPLETED'
    | 'REJECTED'
    | 'FAILED'
    | 'CANCELLED'
  >;
  trackingId?: string;
  /** Provider invoice UUID used by Peppol TDD retry/withdraw (not trackingId). */
  invoiceId?: string;
  companyId?: string;
  message?: string;
  rejectionReason?: string;
  raw: Record<string, unknown>;
  normalized?: NormalizedAspLifecycle;
};

export type AspRetryResult = {
  ok: boolean;
  message?: string;
  raw: Record<string, unknown>;
};

/** Shared query for Peppol TDD retry / withdraw. */
export type AspTddActionQuery = {
  companyId: string;
  /** Normal ASP invoice UUID from document-status. */
  invoiceId?: string;
  /** Use when Evatra tracked the failure under an invalid-document id. */
  invalidInvoiceId?: string;
};

/** Peppol TDD detail from GET /peppol/get-tdd. */
export type AspTddDetailResult = {
  ok: boolean;
  tddId?: string;
  status?: string;
  role?: string;
  country?: string;
  documentType?: string;
  documentScope?: string;
  invoiceInstanceIdentifier?: string;
  tddInstanceIdentifier?: string;
  taxExclusiveAmount?: number;
  totalAmount?: number;
  createdDate?: string;
  updateDate?: string;
  /** Base64-encoded TDD/Peppol XML when Evatra returns it. */
  xmlBase64?: string;
  message?: string;
  raw: Record<string, unknown>;
};

export type AspInvalidDocumentItem = {
  id?: string;
  companyId?: string;
  documentType?: string;
  customerName?: string;
  customerVAT?: string;
  currency?: string;
  allowanceTotalAmount?: number;
  errorType?: string;
  errorMessage?: string;
  governmentStatus?: string;
  instanceIdentifier?: string;
  createdTime?: string;
  raw: Record<string, unknown>;
};

export type AspInvalidDocumentsQuery = {
  companyId: string;
  pageNumber?: number;
  pageSize?: number;
};

/** Paginated Peppol invalid documents from GET /peppol/invalid-documents. */
export type AspInvalidDocumentsResult = {
  ok: boolean;
  pageNumber: number;
  pageSize: number;
  content: AspInvalidDocumentItem[];
  message?: string;
  raw: Record<string, unknown>;
};

export type AspMlsErrorLine = {
  description?: string;
  errorField?: string;
  responseCode?: string;
  statusReasonCode?: string;
  raw: Record<string, unknown>;
};

export type AspMlsItem = {
  direction?: string;
  mlsType?: string;
  responseType?: string;
  receivedTime?: string;
  errorLines: AspMlsErrorLine[];
  raw: Record<string, unknown>;
};

/** Peppol MLS reply list from invoice-mls-list or tdd-mls-list. */
export type AspMlsListResult = {
  ok: boolean;
  items: AspMlsItem[];
  message?: string;
  raw: Record<string, unknown> | unknown[];
};

/** Per-document outcome from Evatra ERP delete (single or bulk). */
export type AspDeleteItemResult = {
  documentId: string;
  status: string;
  errorCode?: string;
  message?: string;
  contentPreserved?: boolean;
  currentStatus?: string;
};

export type AspDeleteResult = {
  ok: boolean;
  deleted: number;
  refused: number;
  results: AspDeleteItemResult[];
  message?: string;
  raw: Record<string, unknown>;
};

export type AspConnectionTestResult = {
  ok: boolean;
  message: string;
  raw?: Record<string, unknown>;
};

export class AspSubmissionError extends Error {
  constructor(
    message: string,
    readonly responseBody?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AspSubmissionError';
  }
}

/** Per-adapter admin connection field (tenant secrets only — not host/paths). */
export type AspAdapterCredentialField = {
  name: string;
  label: string;
  inputType: 'text' | 'password' | 'email';
  required?: boolean;
  secret?: boolean;
};

/** Adapter-owned endpoints for one environment (from env/code, not admin mapping UI). */
export type AspAdapterEndpointDefaults = {
  baseUrl: string;
  loginPath: string;
  invoiceSubmitPath: string;
  statusPath: string;
  retryTddPath: string;
  getTddPath: string;
  withdrawTddPath: string;
  invalidDocumentsPath: string;
  invoiceMlsListPath: string;
  tddMlsListPath: string;
  invoiceDeletePath: string;
  invoiceDeleteBulkPath: string;
  timeoutMs: number;
};

/**
 * How this Nest adapter is set up in Admin.
 * Another ASP = another adapter implementing its own profile
 * (different auth fields, host env vars, validation rules).
 */
export type AspAdapterSetupProfile = {
  authType: string;
  hubLocal: boolean;
  connectionHint: string;
  connectionCredentialFields: AspAdapterCredentialField[];
  /** null = hub-local (no outbound ASP host). */
  resolveEndpoints(environment: string): AspAdapterEndpointDefaults | null;
};

export interface AspProviderAdapter {
  readonly provider: string;
  /** Adapter-owned setup: credential fields + environment endpoints. */
  getSetupProfile(): AspAdapterSetupProfile;
  submitInvoice(context: AspSubmissionContext): Promise<AspSubmissionResult>;
  getDocumentStatus(
    runtime: AspRuntimeCredentials,
    trackingId: string,
    /** Required for GET /invoice/get-document-status-by-tracking; optional for legacy path poll. */
    companyId?: string,
  ): Promise<AspDocumentStatusResult>;
  retryTddFailed(
    runtime: AspRuntimeCredentials,
    query: AspTddActionQuery,
  ): Promise<AspRetryResult>;
  /** Withdraw / cancel a failed Peppol TDD (`POST /peppol/tdd/withdraw`). */
  withdrawTdd(
    runtime: AspRuntimeCredentials,
    query: AspTddActionQuery,
  ): Promise<AspRetryResult>;
  /** Fetch Peppol TDD detail (`GET /peppol/get-tdd`). */
  getTdd(
    runtime: AspRuntimeCredentials,
    invoiceId: string,
    companyId: string,
  ): Promise<AspTddDetailResult>;
  /** List Peppol invalid documents (`GET /peppol/invalid-documents`). */
  getInvalidDocuments(
    runtime: AspRuntimeCredentials,
    query: AspInvalidDocumentsQuery,
  ): Promise<AspInvalidDocumentsResult>;
  /** Peppol MLS replies for an invoice (`GET /peppol/invoice-mls-list`). */
  getInvoiceMlsList(
    runtime: AspRuntimeCredentials,
    invoiceId: string,
    companyId: string,
  ): Promise<AspMlsListResult>;
  /** Peppol MLS replies for a TDD (`GET /peppol/tdd-mls-list`). */
  getTddMlsList(
    runtime: AspRuntimeCredentials,
    tddId: string,
    companyId: string,
  ): Promise<AspMlsListResult>;
  /** Delete one unsent ERP invoice (`DELETE /invoice/erp/{documentId}`). */
  deleteInvoice(
    runtime: AspRuntimeCredentials,
    documentId: string,
  ): Promise<AspDeleteResult>;
  /** Delete several unsent ERP invoices (`POST /invoice/erp/delete`, ≤100). */
  deleteInvoices(
    runtime: AspRuntimeCredentials,
    documentIds: string[],
  ): Promise<AspDeleteResult>;
  testConnection?(
    runtime: AspRuntimeCredentials,
  ): Promise<AspConnectionTestResult>;
}

export type AspConnectionWithProvider = AspConnection & {
  aspProvider: AspProvider;
  credentials: AspCredential[];
  legalEntity?: LegalEntity;
};

export type AspProviderWithConfigs = AspProvider & {
  apiConfigs: AspProviderApiConfig[];
};

/** Custom Nest adapters registered in code. */
export const REGISTERED_ADAPTER_CODES = ['EVATRA', 'GENERIC', 'HUB_INGEST'] as const;
export type RegisteredAdapterCode = (typeof REGISTERED_ADAPTER_CODES)[number];

/**
 * Hub-local ingest adapters: accept invoices that enter via POST /invoices
 * (source system → hub only). No outbound ASP HTTP — baseUrl / submit paths optional.
 */
export const HUB_LOCAL_ADAPTER_CODES = ['HUB_INGEST'] as const;
export type HubLocalAdapterCode = (typeof HUB_LOCAL_ADAPTER_CODES)[number];

export function isHubLocalAdapterCode(providerCode: string): boolean {
  const code = (providerCode ?? '').trim().toUpperCase();
  return (HUB_LOCAL_ADAPTER_CODES as readonly string[]).includes(code);
}

export const ADAPTER_MODE = {
  CUSTOM: 'CUSTOM',
} as const;
export type AdapterMode = (typeof ADAPTER_MODE)[keyof typeof ADAPTER_MODE];
