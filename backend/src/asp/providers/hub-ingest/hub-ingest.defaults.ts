import type { AspAdapterSetupProfile } from '../../asp.types';

/** Hub-local ingest — no outbound ASP host or tenant ASP secrets. */
export function buildHubIngestSetupProfile(): AspAdapterSetupProfile {
  return {
    authType: 'NONE',
    hubLocal: true,
    connectionHint:
      'HUB_INGEST adapter — hub-only ingest. No ASP base URL or credentials.',
    connectionCredentialFields: [],
    resolveEndpoints: () => null,
  };
}
