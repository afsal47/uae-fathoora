import axios from 'axios';

const CSRF_COOKIE = 'eih_csrf';
const LEGACY_ADMIN_KEY_STORAGE = 'eih_admin_key';
const LEGACY_ADMIN_KEY_AT_STORAGE = 'eih_admin_key_at';

/** Remove legacy localStorage admin key (never store secrets in the browser). */
export function clearLegacyAdminKeyStorage() {
  localStorage.removeItem(LEGACY_ADMIN_KEY_STORAGE);
  localStorage.removeItem(LEGACY_ADMIN_KEY_AT_STORAGE);
}

function readCookie(name: string): string | null {
  const parts = document.cookie.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    if (key !== name) continue;
    const raw = part.slice(idx + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

function resolveApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_URL?.trim();
  if (!configured) {
    // Same-origin via Vite proxy — required for HttpOnly session cookies on localhost.
    return '/v1';
  }
  const origin = configured.replace(/\/+$/, '');
  return origin.endsWith('/v1') ? origin : `${origin}/v1`;
}

/** API origin without the /v1 prefix, or empty when calls stay same-origin. */
export function getApiOrigin(): string {
  const base = resolveApiBaseUrl();
  return base.startsWith('http') ? base.replace(/\/v1$/, '') : '';
}

const api = axios.create({
  baseURL: resolveApiBaseUrl(),
  withCredentials: true,
});

api.interceptors.request.use((config) => {
  const method = (config.method ?? 'get').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    const csrf = readCookie(CSRF_COOKIE);
    if (csrf && !config.headers['x-csrf-token']) {
      config.headers['x-csrf-token'] = csrf;
    }
  }
  return config;
});

api.interceptors.response.use(
  (r) => r,
  (error) => {
    // Only force login on a confirmed expired/invalid session — never on
    // network/proxy errors while Nest is restarting after a code change.
    if (
      axios.isAxiosError(error) &&
      error.response?.status === 401 &&
      error.response.data !== undefined &&
      !String(error.config?.url ?? '').includes('/admin/auth/login') &&
      !String(error.config?.url ?? '').includes('/admin/auth/me')
    ) {
      const path = window.location.pathname;
      if (path !== '/login') {
        window.location.href = '/login';
      }
    }
    return Promise.reject(error);
  },
);

export type AdminLoginResult = {
  ok: boolean;
  csrfToken: string;
  expiresAt: string;
};

/** Exchange ADMIN_API_KEY for a server session cookie (key is not stored in the browser). */
export async function loginAdmin(adminKey: string): Promise<AdminLoginResult> {
  clearLegacyAdminKeyStorage();
  const { data } = await api.post<AdminLoginResult>('/admin/auth/login', {
    adminKey,
  });
  return data;
}

export async function logoutAdminSession(): Promise<void> {
  clearLegacyAdminKeyStorage();
  try {
    await api.post('/admin/auth/logout');
  } catch {
    // Session may already be expired; still clear local legacy state.
  }
}

/** Returns true when the HttpOnly admin session cookie is accepted by the server. */
export async function checkAdminSession(): Promise<boolean> {
  clearLegacyAdminKeyStorage();
  try {
    await api.get('/admin/auth/me');
    return true;
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      return false;
    }
    throw error;
  }
}

export type LegalEntity = {
  id: string;
  tenantId: string;
  code: string;
  name: string;
  trn?: string | null;
  email?: string | null;
  isActive: boolean;
};

export type Tenant = {
  id: string;
  code: string;
  name: string;
  trn: string | null;
  email: string | null;
  aspProvider: string;
  aspBaseUrl: string | null;
  aspApiKey: string | null;
  /** Evatra submit invoiceType (e.g. UAE_PINT). */
  aspInvoiceType?: string;
  /** Evatra submit businessType (e.g. B2B). */
  aspBusinessType?: string;
  /** Evatra submit invoiceSource (e.g. ERP). */
  aspInvoiceSource?: string;
  isActive: boolean;
  createdAt: string;
  integrations: Integration[];
  _count?: { invoices: number };
};

export type Integration = {
  id: string;
  tenantId: string;
  code: string;
  name: string;
  authType: string;
  apiKey: string;
  apiSecret: string;
  legalEntityId?: string | null;
  legalEntity?: Pick<
    LegalEntity,
    'id' | 'code' | 'name' | 'trn' | 'isActive'
  > | null;
  isActive: boolean;
  createdAt: string;
  _count?: { invoices: number };
};

export type InvoiceEvent = {
  id: string;
  type: string;
  fromStatus: string | null;
  toStatus: string | null;
  message: string;
  createdAt: string;
};

export type InvoiceLine = {
  id: string;
  lineNumber: number;
  description: string;
  quantity: string;
  unitPrice: string;
  netAmount: string;
  vatRate: string;
  vatCategory: string;
  taxAmount: string;
  totalAmount: string;
};

/** Extra fields from the source-system create payload (stored as ASP passthrough). */
export type InvoiceSourcePayload = {
  taxPointDate?: string;
  dueDate?: string;
  taxCurrencyCode?: string;
  accountingCost?: string;
  contractReference?: string;
  paymentMeans?: Record<string, unknown>;
  paymentTerms?: Record<string, unknown>;
  delivery?: Record<string, unknown>;
  invoicePeriod?: Record<string, unknown>;
  precedingInvoiceRef?: { id?: string; issueDate?: string; [key: string]: unknown };
  againstDCNoteId?: string;
  againstCreditNoteId?: string;
  creditNoteReasonCode?: string;
  reasonCode?: string;
  orderReference?: Record<string, unknown>;
  allowanceCharges?: Record<string, unknown>[];
  transactionFlags?: Record<string, unknown>;
  profileExecutionId?: string;
  principalTrn?: string;
  exchangeRate?: number;
  taxInclusiveAmountInAed?: number;
  references?: Record<string, unknown>;
  seller?: {
    endpointId?: string;
    endpointScheme?: string;
    legalRegistration?: Record<string, unknown>;
    contact?: Record<string, unknown>;
    addressLine3?: string;
    address?: Record<string, unknown>;
    [key: string]: unknown;
  };
  buyer?: {
    endpointId?: string;
    endpointScheme?: string;
    legalRegistration?: Record<string, unknown>;
    contact?: Record<string, unknown>;
    addressLine3?: string;
    address?: Record<string, unknown>;
    [key: string]: unknown;
  };
  lines?: Array<{
    unitCode?: string;
    itemDescription?: string;
    vatExemptionReason?: string;
    vatExemptionReasonCode?: string;
    rcmNatureCode?: string;
    classificationId?: string;
    classificationScheme?: string;
    accountingCost?: string;
    orderLineReferenceId?: string;
    invoicePeriod?: Record<string, unknown>;
    allowanceCharges?: Record<string, unknown>[];
    [key: string]: unknown;
  }>;
  [key: string]: unknown;
};

export type Invoice = {
  id: number;
  tenantId: string;
  integrationId: string;
  sourceSystem: string;
  sourceDocumentId: string;
  idempotencyKey?: string;
  invoiceNumber: string;
  sourceSystemDCNoteId?: string | null;
  documentType: string;
  status: string;
  /** Hub ingest/validation stage (RECEIVED, QUEUED, …). */
  hubProcessingStatus?: string | null;
  /** Real ASP submission outcome (PENDING, ACCEPTED, NOT_APPLICABLE, …). */
  aspSubmissionStatus?: string | null;
  peppolDeliveryStatus?: string | null;
  taxReportingStatus?: string | null;
  /** Adapter/ASP raw status — e.g. HUB_INGEST_ACCEPTED vs EVATRA processStatus. */
  providerStatusRaw?: string | null;
  issueDate: string;
  currencyCode: string;
  sellerName: string;
  sellerTrn?: string | null;
  sellerAddressLine1?: string | null;
  sellerAddressLine2?: string | null;
  sellerCity?: string | null;
  sellerState?: string | null;
  sellerPostalCode?: string | null;
  sellerCountryCode?: string;
  buyerName: string;
  buyerTrn?: string | null;
  buyerAddressLine1?: string | null;
  buyerAddressLine2?: string | null;
  buyerCity?: string | null;
  buyerState?: string | null;
  buyerPostalCode?: string | null;
  buyerCountryCode?: string;
  subtotalAmount: string;
  taxAmount: string;
  totalAmount: string;
  notes?: string | null;
  aspMessageId: string | null;
  aspReferenceId: string | null;
  aspResponse?: string | null;
  submissionAttempts: number;
  lastSubmissionError: string | null;
  lastSubmissionAt?: string | null;
  rejectionReason: string | null;
  submittedAt?: string | null;
  acceptedAt?: string | null;
  rejectedAt?: string | null;
  cancelledAt?: string | null;
  createdAt: string;
  updatedAt?: string;
  lines: InvoiceLine[];
  events: InvoiceEvent[];
  /** Parsed source-system pass-through fields from create request */
  sourcePayload?: InvoiceSourcePayload | null;
};

/** Nest list endpoints must return arrays; HTML/error bodies crash .map/.reduce. */
function asArray<T>(data: unknown): T[] {
  return Array.isArray(data) ? data : [];
}

export const tenantApi = {
  list: () => api.get<Tenant[]>('/tenants').then((r) => asArray<Tenant>(r.data)),
  get: (id: string) => api.get<Tenant>(`/tenants/${id}`).then(r => r.data),
  getByCode: (code: string) => api.get<Tenant>(`/tenants/code/${code}`).then(r => r.data),
  create: (data: Record<string, unknown>) => api.post<Tenant>('/tenants', data).then(r => r.data),
  update: (id: string, data: Record<string, unknown>) => api.patch<Tenant>(`/tenants/${id}`, data).then(r => r.data),
};

export const integrationApi = {
  list: (tenantId: string) =>
    api
      .get<Integration[]>(`/tenants/${tenantId}/integrations`)
      .then((r) => asArray<Integration>(r.data)),
  get: (tenantId: string, id: string) => api.get<Integration>(`/tenants/${tenantId}/integrations/${id}`).then(r => r.data),
  create: (tenantId: string, data: Record<string, unknown>) => api.post<Integration>(`/tenants/${tenantId}/integrations`, data).then(r => r.data),
  update: (tenantId: string, id: string, data: Record<string, unknown>) => api.patch<Integration>(`/tenants/${tenantId}/integrations/${id}`, data).then(r => r.data),
  regenerateKeys: (tenantId: string, id: string) => api.post<Integration>(`/tenants/${tenantId}/integrations/${id}/regenerate-keys`).then(r => r.data),
};

export const invoiceApi = {
  list: () =>
    api.get<Invoice[]>('/admin/invoices').then((r) => asArray<Invoice>(r.data)),
  get: (id: number | string) =>
    api.get<Invoice>(`/admin/invoices/${id}`).then((r) => r.data),
  syncStatus: (id: number | string) =>
    api.post<Invoice>(`/admin/invoices/${id}/sync-status`).then((r) => r.data),
  /** Attach ASP trackingId to SUBMISSION_UNKNOWN, then reconcile (never resubmits). */
  attachTrackingId: (
    id: number | string,
    data: { trackingId: string; note?: string },
  ) =>
    api
      .post<Invoice>(`/admin/invoices/${id}/attach-tracking-id`, data)
      .then((r) => r.data),
  /** Reconcile SUBMISSION_UNKNOWN via existing ASP trackingId (never resubmits). */
  reconcileSubmission: (id: number | string, data?: { note?: string }) =>
    api
      .post<Invoice>(`/admin/invoices/${id}/reconcile-submission`, data ?? {})
      .then((r) => r.data),
  xml: (id: number | string) =>
    api
      .get<string>(`/admin/invoices/${id}/xml`, {
        responseType: 'text',
        transformResponse: [(data) => data],
      })
      .then((r) => r.data),
};

export type AspProvider = {
  id: string;
  code: string;
  name: string;
  status: string;
  adapterMode?: 'CUSTOM' | string;
  adapterRegistered?: boolean;
  integrationReady?: boolean;
  integrationImplementationStatus?: string;
  apiConfigs?: AspApiConfig[];
};

/** Nest-registered custom adapter from GET /asp-providers/adapters */
export type AspAdapterCredentialField = {
  name: string;
  label: string;
  inputType: 'text' | 'password' | 'email';
  required?: boolean;
  secret?: boolean;
};

export type AspAdapterCatalogItem = {
  code: string;
  name: string;
  adapterMode: 'CUSTOM';
  hubLocal: boolean;
  authType: string;
  connectionHint: string;
  connectionCredentialFields: AspAdapterCredentialField[];
  alreadyConfigured: boolean;
  providerId?: string | null;
  providerStatus?: string | null;
  providerName?: string | null;
};

export type AspApiConfig = {
  id: string;
  aspProviderId: string;
  environment: string;
  baseUrl?: string | null;
  loginPath?: string | null;
  invoiceSubmitPath?: string | null;
  statusPath?: string | null;
  httpMethod?: string;
  statusHttpMethod?: string;
  authType?: string;
  authConfigJson?: string | null;
  contentType?: string;
  statusContentType?: string;
  timeoutMs: number;
  retryMaxAttempts?: number;
  retryBackoffMs?: number;
  headerMappingsJson?: string | null;
  statusHeaderMappingsJson?: string | null;
  requestMappingJson?: string | null;
  statusRequestMappingJson?: string | null;
  responseMappingJson?: string | null;
  configVersion?: number;
  isActive: boolean;
};

export type AspConnection = {
  id: string;
  tenantId: string;
  legalEntityId: string;
  aspProviderId: string;
  environment: string;
  status: string;
  lastTestAt?: string | null;
  lastTestStatus?: string | null;
  credentialKeys?: string[];
  adapterRegistered?: boolean;
  aspProvider?: AspProvider;
  legalEntity?: LegalEntity;
};

export const aspProviderApi = {
  list: () =>
    api
      .get<AspProvider[]>('/asp-providers')
      .then((r) => asArray<AspProvider>(r.data)),
  listAdapters: () =>
    api
      .get<AspAdapterCatalogItem[]>('/asp-providers/adapters')
      .then((r) => asArray<AspAdapterCatalogItem>(r.data)),
  update: (id: string, data: Record<string, unknown>) =>
    api.patch<AspProvider>(`/asp-providers/${id}`, data).then((r) => r.data),
  /** Read-only seeded endpoint settings (adapter-owned; not admin-editable). */
  listApiConfigs: (providerId: string) =>
    api
      .get<AspApiConfig[]>(`/asp-providers/${providerId}/api-configs`)
      .then((r) => r.data),
};

export const legalEntityApi = {
  list: (tenantId: string) =>
    api
      .get<LegalEntity[]>(`/tenants/${tenantId}/legal-entities`)
      .then((r) => asArray<LegalEntity>(r.data)),
  create: (tenantId: string, data: Record<string, unknown>) =>
    api
      .post<LegalEntity>(`/tenants/${tenantId}/legal-entities`, data)
      .then((r) => r.data),
  update: (tenantId: string, id: string, data: Record<string, unknown>) =>
    api
      .patch<LegalEntity>(`/tenants/${tenantId}/legal-entities/${id}`, data)
      .then((r) => r.data),
};

export const aspConnectionApi = {
  list: (tenantId: string, legalEntityId?: string) =>
    api
      .get<AspConnection[]>(`/tenants/${tenantId}/asp-connections`, {
        params: legalEntityId ? { legalEntityId } : undefined,
      })
      .then((r) => asArray<AspConnection>(r.data)),
  create: (tenantId: string, data: Record<string, unknown>) =>
    api
      .post<AspConnection>(`/tenants/${tenantId}/asp-connections`, data)
      .then((r) => r.data),
  update: (tenantId: string, id: string, data: Record<string, unknown>) =>
    api
      .patch<AspConnection>(`/tenants/${tenantId}/asp-connections/${id}`, data)
      .then((r) => r.data),
  test: (tenantId: string, id: string) =>
    api
      .post<{ ok: boolean; message: string }>(
        `/tenants/${tenantId}/asp-connections/${id}/test`,
      )
      .then((r) => r.data),
  delete: (tenantId: string, id: string) =>
    api
      .delete<{ ok: boolean; id: string }>(
        `/tenants/${tenantId}/asp-connections/${id}`,
      )
      .then((r) => r.data),
};

// ── Admin Operations Portal ──────────────────────────────────────────

export type CompanyInvoiceStatusCount = {
  status: string;
  count: number;
};

export type CompanyAspConnection = {
  id: string;
  legalEntityId: string;
  legalEntity?: Pick<LegalEntity, 'id' | 'code' | 'name'> | null;
  aspProviderId: string;
  aspProvider?: Pick<AspProvider, 'id' | 'code' | 'name' | 'status'> | null;
  environment: string;
  status: string;
  connectionVersion?: number;
  lastTestAt?: string | null;
  lastTestStatus?: string | null;
  /** Credential KEYS only — never values. */
  credentialKeys: string[];
  createdAt: string;
  updatedAt?: string;
};

export type CompanyDetails = {
  id: string;
  code: string;
  name: string;
  trn: string | null;
  email: string | null;
  isActive: boolean;
  invoiceSequence?: number;
  createdAt: string;
  updatedAt?: string;
  invoiceCount: number;
  invoicesByStatus: CompanyInvoiceStatusCount[];
  legalEntities: LegalEntity[];
  integrations: Integration[];
  aspConnections: CompanyAspConnection[];
};

export type AspSubmissionListItem = {
  id: string;
  invoiceId: number;
  attemptNo: number;
  status: string;
  aspApiConfigVersionId?: string | null;
  aspConnectionVersionId?: string | null;
  pintRulePackId?: string | null;
  customizationId?: string | null;
  profileId?: string | null;
  pintAeRelease?: string | null;
  errorMessage?: string | null;
  createdAt: string;
  invoice?: {
    id: number;
    tenantId: string;
    invoiceNumber: string;
    sourceDocumentId?: string | null;
    documentType: string;
    status: string;
    sellerName: string;
    buyerName: string;
    totalAmount: string;
    currencyCode: string;
    aspMessageId?: string | null;
    tenant?: { id: string; code: string; name: string };
  };
};

export type AspSubmissionDetail = AspSubmissionListItem & {
  xml?: string | null;
  payloadJson?: string | null;
  aspResponse?: string | null;
  pintRulePack?: {
    id: string;
    release: string;
    isActive: boolean;
  } | null;
  invoice?: AspSubmissionListItem['invoice'] & {
    aspReferenceId?: string | null;
  };
};

export type PaginatedResult<T> = {
  page: number;
  pageSize: number;
  total: number;
  items: T[];
  note?: string;
};

export const adminOpsApi = {
  getCompany: (tenantId: string) =>
    api.get<CompanyDetails>(`/admin/companies/${tenantId}`).then((r) => r.data),

  listSubmissions: (params?: {
    tenantId?: string;
    status?: string;
    invoiceId?: string | number;
    search?: string;
    page?: number;
    pageSize?: number;
  }) =>
    api
      .get<PaginatedResult<AspSubmissionListItem>>('/admin/submissions', {
        params,
      })
      .then((r) => r.data),

  getSubmission: (id: string) =>
    api
      .get<AspSubmissionDetail>(`/admin/submissions/${id}`)
      .then((r) => r.data),
};

export default api;
