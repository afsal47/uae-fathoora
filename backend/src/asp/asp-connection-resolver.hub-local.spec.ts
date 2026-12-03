import { AspConnectionResolverService } from './asp-connection-resolver.service';
import { AspProviderResolverService } from './asp-provider-resolver.service';
import { AspUrlValidator } from './asp-url.validator';

describe('AspConnectionResolverService hub-local ingest', () => {
  it('builds runtime for HUB_INGEST without baseUrl or submit path', async () => {
    const prisma = {
      aspProviderApiConfigVersion: { findUnique: jest.fn().mockResolvedValue(null) },
      aspProviderApiConfig: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'cfg-1',
          baseUrl: null,
          invoiceSubmitPath: null,
          loginPath: null,
          statusPath: null,
          timeoutMs: 30_000,
          authType: 'NONE',
          authConfigJson: null,
          httpMethod: 'POST',
          contentType: 'application/json',
          retryMaxAttempts: 0,
          retryBackoffMs: 1000,
          headerMappingsJson: null,
          requestMappingJson: null,
          responseMappingJson: null,
          configVersion: 1,
          activeVersionId: null,
        }),
      },
    };

    const secrets = {
      decrypt: jest.fn((v: string) => v),
    };

    const aspUrls = {
      assertSafeUrl: jest.fn(),
      assertRequestUrl: jest.fn(),
    } as unknown as AspUrlValidator;

    const providerResolver = {
      isRegistered: () => true,
      isHubLocalAdapter: (code: string) => code === 'HUB_INGEST',
    } as unknown as AspProviderResolverService;

    const resolver = new AspConnectionResolverService(
      prisma as never,
      secrets as never,
      aspUrls,
      providerResolver,
    );

    const runtime = await resolver.toRuntimeWithApiConfig(
      {
        id: 'conn-1',
        tenantId: 't1',
        legalEntityId: 'le1',
        aspProviderId: 'p1',
        environment: 'SANDBOX',
        aspProvider: {
          code: 'HUB_INGEST',
          status: 'ACTIVE',
          adapterMode: 'CUSTOM',
        },
        credentials: [],
      } as never,
      null,
    );

    expect(runtime.providerCode).toBe('HUB_INGEST');
    expect(runtime.origin).toBe('');
    expect(runtime.submitUrl).toBe('');
    expect(aspUrls.assertSafeUrl).not.toHaveBeenCalled();
    expect(runtime.integrationConfig?.apiConfigId).toBe('cfg-1');
  });

  it('allows HUB_INGEST with no API config at all', async () => {
    const prisma = {
      aspProviderApiConfigVersion: { findUnique: jest.fn().mockResolvedValue(null) },
      aspProviderApiConfig: { findFirst: jest.fn().mockResolvedValue(null) },
    };

    const resolver = new AspConnectionResolverService(
      prisma as never,
      { decrypt: jest.fn() } as never,
      { assertSafeUrl: jest.fn(), assertRequestUrl: jest.fn() } as never,
      {
        isRegistered: () => true,
        isHubLocalAdapter: (code: string) => code === 'HUB_INGEST',
      } as never,
    );

    const runtime = await resolver.toRuntimeWithApiConfig(
      {
        id: 'conn-1',
        tenantId: 't1',
        legalEntityId: 'le1',
        aspProviderId: 'p1',
        environment: 'SANDBOX',
        aspProvider: {
          code: 'HUB_INGEST',
          status: 'INACTIVE',
          adapterMode: 'CUSTOM',
        },
        credentials: [],
      } as never,
      null,
    );

    expect(runtime.submitUrl).toBe('');
    expect(runtime.integrationConfig).toBeUndefined();
  });
});
