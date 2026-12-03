import { AspProviderApiConfig } from '@prisma/client';
import { buildAspConfigSnapshot } from '../api-config/config-snapshot';
import { parseAndValidateMappings } from '../api-config/mapping.validator';

/** Build secret-free API config snapshot JSON for an immutable version row. */
export function buildApiConfigVersionSnapshot(params: {
  apiConfig: AspProviderApiConfig;
  providerCode: string;
  adapterMode: string;
}): Record<string, unknown> {
  const mappings = parseAndValidateMappings({
    authType: params.apiConfig.authType,
    authConfigJson: params.apiConfig.authConfigJson,
    httpMethod: params.apiConfig.httpMethod,
    contentType: params.apiConfig.contentType,
    statusHttpMethod: params.apiConfig.statusHttpMethod,
    statusContentType: params.apiConfig.statusContentType,
    retryMaxAttempts: params.apiConfig.retryMaxAttempts,
    retryBackoffMs: params.apiConfig.retryBackoffMs,
    headerMappingsJson: params.apiConfig.headerMappingsJson,
    statusHeaderMappingsJson: params.apiConfig.statusHeaderMappingsJson,
    requestMappingJson: params.apiConfig.requestMappingJson,
    statusRequestMappingJson: params.apiConfig.statusRequestMappingJson,
    responseMappingJson: params.apiConfig.responseMappingJson,
  });

  return buildAspConfigSnapshot({
    apiConfig: params.apiConfig,
    providerCode: params.providerCode,
    adapterMode: params.adapterMode,
    mappings,
  });
}

/** Fields restored onto the live asp_provider_api_configs row from a version snapshot. */
export function liveConfigDataFromSnapshot(
  snapshot: Record<string, unknown>,
): {
  baseUrl: string | null;
  loginPath: string | null;
  invoiceSubmitPath: string | null;
  statusPath: string | null;
  httpMethod: string;
  statusHttpMethod: string;
  authType: string;
  authConfigJson: string | null;
  contentType: string;
  statusContentType: string;
  timeoutMs: number;
  retryMaxAttempts: number;
  retryBackoffMs: number;
  headerMappingsJson: string | null;
  statusHeaderMappingsJson: string | null;
  requestMappingJson: string | null;
  statusRequestMappingJson: string | null;
  responseMappingJson: string | null;
} {
  return {
    baseUrl: (snapshot.baseUrl as string | null | undefined) ?? null,
    loginPath: (snapshot.loginPath as string | null | undefined) ?? null,
    invoiceSubmitPath:
      (snapshot.invoiceSubmitPath as string | null | undefined) ?? null,
    statusPath: (snapshot.statusPath as string | null | undefined) ?? null,
    httpMethod: String(snapshot.httpMethod ?? 'POST'),
    statusHttpMethod: String(snapshot.statusHttpMethod ?? 'GET'),
    authType: String(snapshot.authType ?? 'NONE'),
    authConfigJson: snapshot.authConfig
      ? JSON.stringify(snapshot.authConfig)
      : null,
    contentType: String(snapshot.contentType ?? 'application/json'),
    statusContentType: String(snapshot.statusContentType ?? 'application/json'),
    timeoutMs: Number(snapshot.timeoutMs ?? 30_000),
    retryMaxAttempts: Number(snapshot.retryMaxAttempts ?? 0),
    retryBackoffMs: Number(snapshot.retryBackoffMs ?? 1000),
    headerMappingsJson: snapshot.headerMappings
      ? JSON.stringify(snapshot.headerMappings)
      : null,
    statusHeaderMappingsJson: snapshot.statusHeaderMappings
      ? JSON.stringify(snapshot.statusHeaderMappings)
      : null,
    requestMappingJson: snapshot.requestMapping
      ? JSON.stringify(snapshot.requestMapping)
      : null,
    statusRequestMappingJson: snapshot.statusRequestMapping
      ? JSON.stringify(snapshot.statusRequestMapping)
      : null,
    responseMappingJson: snapshot.responseMapping
      ? JSON.stringify(snapshot.responseMapping)
      : null,
  };
}

export function buildConnectionVersionMeta(params: {
  aspProviderId: string;
  environment: string;
  connectionStatus: string;
  credentialKeys: string[];
  credentialRevision: number;
}): {
  credentialKeysJson: string;
  metaJson: string;
} {
  return {
    credentialKeysJson: JSON.stringify(params.credentialKeys),
    metaJson: JSON.stringify({
      aspProviderId: params.aspProviderId,
      environment: params.environment,
      connectionStatus: params.connectionStatus,
      credentialRevision: params.credentialRevision,
      credentialKeys: params.credentialKeys,
      capturedAt: new Date().toISOString(),
    }),
  };
}

export function publicConnectionAudit(params: {
  id: string;
  aspProviderId: string;
  environment: string;
  status: string;
  connectionVersion: number;
  credentialRevision: number;
  credentialKeys: string[];
}): Record<string, unknown> {
  return {
    id: params.id,
    aspProviderId: params.aspProviderId,
    environment: params.environment,
    status: params.status,
    connectionVersion: params.connectionVersion,
    credentialRevision: params.credentialRevision,
    credentialKeys: params.credentialKeys,
  };
}
