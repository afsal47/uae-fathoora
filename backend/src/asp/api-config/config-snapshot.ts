import { AspProviderApiConfig } from '@prisma/client';
import { ParsedIntegrationMappings } from './mapping.types';

/** Sanitized API config snapshot stored on invoices — never includes secrets. */
export function buildAspConfigSnapshot(params: {
  apiConfig: AspProviderApiConfig;
  providerCode: string;
  adapterMode: string;
  mappings: ParsedIntegrationMappings;
}): Record<string, unknown> {
  const { apiConfig, providerCode, adapterMode, mappings } = params;
  return {
    version: apiConfig.configVersion,
    apiConfigId: apiConfig.id,
    providerCode,
    adapterMode,
    environment: apiConfig.environment,
    baseUrl: apiConfig.baseUrl,
    loginPath: apiConfig.loginPath,
    invoiceSubmitPath: apiConfig.invoiceSubmitPath,
    statusPath: apiConfig.statusPath,
    httpMethod: mappings.httpMethod,
    statusHttpMethod: mappings.statusHttpMethod,
    authType: mappings.authType,
    // authConfig without any accidental secret-looking nested values
    authConfig: sanitizeAuthConfig(mappings.authConfig as Record<string, unknown>),
    contentType: mappings.contentType,
    statusContentType: mappings.statusContentType,
    timeoutMs: apiConfig.timeoutMs,
    retryMaxAttempts: mappings.retryMaxAttempts,
    retryBackoffMs: mappings.retryBackoffMs,
    headerMappings: mappings.headerMappings,
    statusHeaderMappings: mappings.statusHeaderMappings,
    requestMapping: mappings.requestMapping,
    statusRequestMapping: mappings.statusRequestMapping,
    responseMapping: mappings.responseMapping,
    capturedAt: new Date().toISOString(),
  };
}

function sanitizeAuthConfig(config: Record<string, unknown>): Record<string, unknown> {
  const blocked = new Set([
    'clientSecret',
    'password',
    'apiKey',
    'accessToken',
    'token',
    'secret',
  ]);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config ?? {})) {
    if (blocked.has(key.toLowerCase())) continue;
    if (typeof value === 'string' && /secret|password|token/i.test(key)) continue;
    out[key] = value;
  }
  return out;
}

export function maskApiConfigForApi<T extends Record<string, unknown>>(row: T): T {
  // No encrypted secret columns on api config today; keep helper for consistency.
  return row;
}
