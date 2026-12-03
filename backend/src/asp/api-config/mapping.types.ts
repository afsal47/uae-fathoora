/** Allowlisted transformation operations — no JS/SQL/eval. */
export const ALLOWED_TRANSFORM_OPS = [
  'copy',
  'static',
  'toString',
  'base64',
  'join',
  'template',
] as const;

export type TransformOp = (typeof ALLOWED_TRANSFORM_OPS)[number];

export const ALLOWED_AUTH_TYPES = [
  'NONE',
  'API_KEY',
  /** POST login with apiKey+email (JSON), cache jwt, send as request header. */
  'LOGIN_JWT',
  'BEARER',
  'BASIC',
  'OAUTH2_CLIENT_CREDENTIALS',
  'CUSTOM_HEADERS',
] as const;

export type AspAuthType = (typeof ALLOWED_AUTH_TYPES)[number];

export const ALLOWED_HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH'] as const;
export type AspHttpMethod = (typeof ALLOWED_HTTP_METHODS)[number];

/** Status polling may also use DELETE (e.g. cancel-style status probes). */
export const ALLOWED_STATUS_HTTP_METHODS = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
] as const;
export type AspStatusHttpMethod = (typeof ALLOWED_STATUS_HTTP_METHODS)[number];

export type HeaderMapping = {
  name: string;
  /** Static header value (non-secret). */
  value?: string;
  /** Dot-path into source context, e.g. credentials.apiKey */
  from?: string;
  op?: TransformOp;
};

export type BodyFieldMapping = {
  /** Dot-path destination in the request body object. */
  path: string;
  value?: string | number | boolean | null;
  from?: string;
  op?: TransformOp;
  /** For join: list of source paths. */
  fromPaths?: string[];
  separator?: string;
  /** For template: "Hello {{invoice.invoiceNumber}}" — only {{dot.path}} placeholders. */
  template?: string;
};

/** Query-string parameter mapping (used by status polling; optional on submit). */
export type QueryParamMapping = {
  name: string;
  value?: string;
  from?: string;
  op?: TransformOp;
  template?: string;
};

export type RequestMappingConfig = {
  format?: 'json' | 'xml-wrap';
  required?: string[];
  body?: BodyFieldMapping[];
  /** Optional query-string mappings (primarily for status polling). */
  query?: QueryParamMapping[];
};

export type ResponseFieldExtractor = {
  paths: string[];
};

export type ResponseStatusMap = {
  path?: string;
  paths?: string[];
  map?: Record<string, string>;
  default?: string;
};

export type ResponseMappingConfig = {
  aspReferenceId?: ResponseFieldExtractor;
  aspMessageId?: ResponseFieldExtractor;
  documentId?: ResponseFieldExtractor;
  companyId?: ResponseFieldExtractor;
  rejectionReason?: ResponseFieldExtractor;
  errorMessage?: ResponseFieldExtractor;
  status?: ResponseStatusMap;
  acceptedHttpStatuses?: number[];
};

export type AuthConfig = {
  /** Credential key holding the API key / token / password (default varies by authType). */
  apiKeyCredentialKey?: string;
  tokenCredentialKey?: string;
  usernameCredentialKey?: string;
  passwordCredentialKey?: string;
  clientIdCredentialKey?: string;
  clientSecretCredentialKey?: string;
  /** Header name for API key / bearer (defaults: X-Api-Key / Authorization). */
  headerName?: string;
  /** Prefix for bearer header value, default "Bearer ". */
  tokenPrefix?: string;
  /** Where to put the API key: header | query | body | path */
  apiKeyPlacement?: 'header' | 'query' | 'body' | 'path';
  apiKeyQueryParam?: string;
  /** JSON body field path when apiKeyPlacement=body (default apiKey). */
  apiKeyBodyField?: string;
  /** URL path placeholder name when apiKeyPlacement=path (default apiKey → {apiKey}). */
  apiKeyPathParam?: string;
  /** LOGIN_JWT: credential key for portal email (default email). */
  loginEmailCredentialKey?: string;
  /** LOGIN_JWT: JSON body field for apiKey on login request (default apiKey). */
  loginApiKeyBodyField?: string;
  /** LOGIN_JWT: JSON body field for email on login request (default email). */
  loginEmailBodyField?: string;
  /** LOGIN_JWT: response JSON path for token (default jwt). */
  jwtResponsePath?: string;
  /** LOGIN_JWT: response JSON path for expiry (default expirationDate). */
  expirationResponsePath?: string;
  /**
   * LOGIN_JWT: also copy portal apiKey into submit/status JSON body
   * (default true — common for send-document APIs).
   */
  includeApiKeyInBody?: boolean;
  /** OAuth2 token path relative to base URL (or absolute https URL on same host allowlist). */
  tokenPath?: string;
  tokenMethod?: AspHttpMethod;
  scope?: string;
  /** Extra static non-secret headers. */
  staticHeaders?: Record<string, string>;
  /** Map header name → credential key for CUSTOM_HEADERS auth. */
  credentialHeaders?: Record<string, string>;
};

export type ParsedIntegrationMappings = {
  authType: AspAuthType;
  authConfig: AuthConfig;
  httpMethod: AspHttpMethod;
  contentType: string;
  /** Status poll HTTP method; defaults to GET when unset in stored config. */
  statusHttpMethod: AspStatusHttpMethod;
  /** Content-Type for status request bodies (ignored for GET/HEAD-style polls). */
  statusContentType: string;
  retryMaxAttempts: number;
  retryBackoffMs: number;
  headerMappings: HeaderMapping[];
  /** Status-poll-only header mappings (in addition to auth headers). */
  statusHeaderMappings: HeaderMapping[];
  requestMapping: RequestMappingConfig;
  /** Status-poll-only body/query mappings. */
  statusRequestMapping: RequestMappingConfig;
  responseMapping: ResponseMappingConfig;
};
