import { buildAspConfigSnapshot } from '../api-config/config-snapshot';

/** Test helper: run authConfig through the same sanitizer used for invoice snapshots. */
export function sanitizeAuthConfigViaSnapshot(
  authConfig: Record<string, unknown>,
): Record<string, unknown> {
  const snapshot = buildAspConfigSnapshot({
    apiConfig: {
      id: 'cfg-1',
      aspProviderId: 'p1',
      environment: 'SANDBOX',
      baseUrl: 'https://example.test',
      loginPath: '/login',
      invoiceSubmitPath: '/submit',
      statusPath: '/status',
      httpMethod: 'POST',
      statusHttpMethod: 'GET',
      authType: 'API_KEY',
      authConfigJson: JSON.stringify(authConfig),
      contentType: 'application/json',
      statusContentType: 'application/json',
      timeoutMs: 30000,
      retryMaxAttempts: 0,
      retryBackoffMs: 1000,
      headerMappingsJson: null,
      statusHeaderMappingsJson: null,
      requestMappingJson: null,
      statusRequestMappingJson: null,
      responseMappingJson: null,
      configVersion: 1,
      isActive: true,
      activeVersionId: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    providerCode: 'EVATRA',
    adapterMode: 'CUSTOM',
    mappings: {
      httpMethod: 'POST',
      statusHttpMethod: 'GET',
      authType: 'API_KEY',
      authConfig,
      contentType: 'application/json',
      statusContentType: 'application/json',
      retryMaxAttempts: 0,
      retryBackoffMs: 1000,
      headerMappings: [],
      statusHeaderMappings: [],
      requestMapping: {},
      statusRequestMapping: {},
      responseMapping: {},
      timeoutMs: 30000,
    } as never,
  });
  return (snapshot.authConfig ?? {}) as Record<string, unknown>;
}
