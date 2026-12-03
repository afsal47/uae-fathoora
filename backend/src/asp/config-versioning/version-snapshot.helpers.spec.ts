import {
  buildConnectionVersionMeta,
  liveConfigDataFromSnapshot,
  publicConnectionAudit,
} from './version-snapshot.helpers';
import { sanitizeAuthConfigViaSnapshot } from './version-snapshot.helpers.test-utils';

describe('version-snapshot.helpers', () => {
  it('restores live config fields from a secret-free snapshot', () => {
    const live = liveConfigDataFromSnapshot({
      baseUrl: 'https://asp.example/api',
      loginPath: '/login',
      invoiceSubmitPath: '/submit',
      statusPath: '/status/{id}',
      httpMethod: 'POST',
      statusHttpMethod: 'POST',
      authType: 'API_KEY',
      authConfig: { headerName: 'X-Api-Key', credentialKey: 'apiKey' },
      contentType: 'application/json',
      statusContentType: 'application/json',
      timeoutMs: 15000,
      retryMaxAttempts: 2,
      retryBackoffMs: 500,
      headerMappings: [{ name: 'X-Tenant', value: 't1' }],
      statusHeaderMappings: [{ name: 'X-Status', value: 'poll' }],
      requestMapping: { invoiceNumber: '$.invoiceNumber' },
      statusRequestMapping: {
        body: [{ path: 'reference', from: 'trackingId' }],
      },
      responseMapping: { trackingId: '$.id' },
    });

    expect(live.baseUrl).toBe('https://asp.example/api');
    expect(live.authType).toBe('API_KEY');
    expect(live.statusHttpMethod).toBe('POST');
    expect(JSON.parse(live.authConfigJson!)).toEqual({
      headerName: 'X-Api-Key',
      credentialKey: 'apiKey',
    });
    expect(JSON.parse(live.statusHeaderMappingsJson!)).toEqual([
      { name: 'X-Status', value: 'poll' },
    ]);
    expect(live.retryMaxAttempts).toBe(2);
  });

  it('defaults status polling fields when older snapshots omit them', () => {
    const live = liveConfigDataFromSnapshot({
      baseUrl: 'https://asp.example/api',
      statusPath: '/status/{trackingId}',
      httpMethod: 'POST',
      authType: 'NONE',
      contentType: 'application/json',
    });
    expect(live.statusHttpMethod).toBe('GET');
    expect(live.statusContentType).toBe('application/json');
    expect(live.statusHeaderMappingsJson).toBeNull();
    expect(live.statusRequestMappingJson).toBeNull();
  });

  it('records connection credential keys without secret values', () => {
    const meta = buildConnectionVersionMeta({
      aspProviderId: 'prov-1',
      environment: 'SANDBOX',
      connectionStatus: 'ACTIVE',
      credentialKeys: ['apiKey', 'email'],
      credentialRevision: 3,
    });
    expect(JSON.parse(meta.credentialKeysJson)).toEqual(['apiKey', 'email']);
    const parsed = JSON.parse(meta.metaJson);
    expect(parsed.credentialKeys).toEqual(['apiKey', 'email']);
    expect(parsed.credentialRevision).toBe(3);
    expect(JSON.stringify(parsed)).not.toMatch(/secret|password|token/i);
  });

  it('public connection audit never includes encrypted values', () => {
    const audit = publicConnectionAudit({
      id: 'conn-1',
      aspProviderId: 'prov-1',
      environment: 'PRODUCTION',
      status: 'ACTIVE',
      connectionVersion: 2,
      credentialRevision: 4,
      credentialKeys: ['apiKey'],
    });
    expect(audit.credentialKeys).toEqual(['apiKey']);
    expect(audit).not.toHaveProperty('valueEncrypted');
    expect(audit).not.toHaveProperty('credentials');
  });

  it('buildAspConfigSnapshot path strips secret-looking auth keys', () => {
    const sanitized = sanitizeAuthConfigViaSnapshot({
      headerName: 'Authorization',
      credentialKey: 'apiKey',
      clientSecret: 'should-not-appear',
      password: 'nope',
    });
    expect(sanitized.headerName).toBe('Authorization');
    expect(sanitized.credentialKey).toBe('apiKey');
    expect(sanitized.clientSecret).toBeUndefined();
    expect(sanitized.password).toBeUndefined();
  });
});
