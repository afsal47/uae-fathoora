import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Tenant } from '@prisma/client';
import { SecretsCryptoService } from '../auth/secrets-crypto.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  ADAPTER_MODE,
  AspConnectionWithProvider,
  AspRuntimeCredentials,
  isHubLocalAdapterCode,
} from './asp.types';
import { AspUrlValidator } from './asp-url.validator';
import { buildAspConfigSnapshot } from './api-config/config-snapshot';
import { parseAndValidateMappings } from './api-config/mapping.validator';
import { AspProviderResolverService } from './asp-provider-resolver.service';
import { EVATRA_PATHS } from './providers/evatra/evatra.defaults';

@Injectable()
export class AspConnectionResolverService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly secrets: SecretsCryptoService,
    private readonly aspUrls: AspUrlValidator,
    private readonly providerResolver: AspProviderResolverService,
  ) {}

  /**
   * Resolve the active ASP connection for a tenant/legal entity.
   * Provider code comes from the stored connection — never from invoice request body.
   *
   * When `environment` is omitted (invoice ingest default):
   * 1) prefer ACTIVE PRODUCTION
   * 2) if PRODUCTION is missing/inactive, fall back to ACTIVE SANDBOX
   * When `environment` is set explicitly, only that environment is used.
   */
  async resolveForLegalEntity(params: {
    tenantId: string;
    legalEntityId: string;
    environment?: string;
    connectionId?: string | null;
  }): Promise<AspConnectionWithProvider> {
    if (params.connectionId) {
      const byId = await this.prisma.aspConnection.findFirst({
        where: {
          id: params.connectionId,
          tenantId: params.tenantId,
          legalEntityId: params.legalEntityId,
        },
        include: {
          aspProvider: true,
          credentials: true,
          legalEntity: true,
        },
      });
      if (!byId) {
        throw new NotFoundException(
          `ASP connection ${params.connectionId} was not found for this tenant/legal entity.`,
        );
      }
      return byId;
    }

    const preferred = params.environment?.trim().toUpperCase();
    const environments = preferred
      ? [preferred]
      : (['PRODUCTION', 'SANDBOX'] as const);

    const tried: string[] = [];
    for (const environment of environments) {
      tried.push(environment);
      const active = await this.findActiveConnectionsForEnvironment({
        tenantId: params.tenantId,
        legalEntityId: params.legalEntityId,
        environment,
      });

      if (active.length > 1) {
        throw new BadRequestException(
          `Legal entity ${params.legalEntityId} has ${active.length} ACTIVE ASP connections for ${environment}. Keep only one active connection or pass an explicit aspConnectionId.`,
        );
      }

      if (active.length === 1) {
        return active[0];
      }
    }

    throw new BadRequestException(
      `No ACTIVE ASP connection for legal entity ${params.legalEntityId} (tried ${tried.join(' then ')}). Activate PRODUCTION or SANDBOX in ASP Connection Management.`,
    );
  }

  private async findActiveConnectionsForEnvironment(params: {
    tenantId: string;
    legalEntityId: string;
    environment: string;
  }): Promise<AspConnectionWithProvider[]> {
    return this.prisma.aspConnection.findMany({
      where: {
        tenantId: params.tenantId,
        legalEntityId: params.legalEntityId,
        environment: params.environment,
        status: 'ACTIVE',
      },
      include: {
        aspProvider: true,
        credentials: true,
        legalEntity: true,
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async resolveDefaultLegalEntityId(tenantId: string): Promise<string> {
    const entity = await this.prisma.legalEntity.findFirst({
      where: { tenantId, isActive: true },
      orderBy: { createdAt: 'asc' },
    });
    if (!entity) {
      throw new BadRequestException(
        `Tenant ${tenantId} has no active legal entity. Create one before submitting invoices.`,
      );
    }
    return entity.id;
  }

  /**
   * Resolve the legal entity for an invoice:
   * 1) explicit legalEntityCode from payload
   * 2) integration.legalEntityId
   * 3) tenant default active legal entity
   */
  async resolveLegalEntityIdForInvoice(params: {
    tenantId: string;
    legalEntityCode?: string | null;
    integrationLegalEntityId?: string | null;
  }): Promise<string> {
    const code = params.legalEntityCode?.trim();
    if (code) {
      const byCode = await this.prisma.legalEntity.findFirst({
        where: {
          tenantId: params.tenantId,
          code: code.toUpperCase(),
          isActive: true,
        },
      });
      if (!byCode) {
        throw new BadRequestException(
          `Active legal entity code ${code.toUpperCase()} was not found for this tenant.`,
        );
      }
      return byCode.id;
    }

    if (params.integrationLegalEntityId?.trim()) {
      const linked = await this.prisma.legalEntity.findFirst({
        where: {
          id: params.integrationLegalEntityId,
          tenantId: params.tenantId,
          isActive: true,
        },
      });
      if (!linked) {
        throw new BadRequestException(
          `Integration legal entity ${params.integrationLegalEntityId} is missing or inactive for this tenant.`,
        );
      }
      return linked.id;
    }

    return this.resolveDefaultLegalEntityId(params.tenantId);
  }

  toRuntime(
    connection: AspConnectionWithProvider,
    tenantFallback?: Tenant | null,
  ): AspRuntimeCredentials {
    const providerCode = connection.aspProvider.code.toUpperCase();
    const adapterMode =
      (connection.aspProvider as { adapterMode?: string }).adapterMode ??
      ADAPTER_MODE.CUSTOM;

    if (!this.providerResolver.isRegistered(providerCode, adapterMode)) {
      throw new BadRequestException(
        `ASP provider ${providerCode} has no registered backend adapter. Activating a provider in the database does not implement its API.`,
      );
    }

    if (
      connection.aspProvider.status !== 'ACTIVE' &&
      !isHubLocalAdapterCode(providerCode)
    ) {
      throw new BadRequestException(
        `ASP provider ${providerCode} is not ACTIVE.`,
      );
    }

    const credentials: Record<string, string> = {};
    for (const row of connection.credentials) {
      const plain = this.secrets.decrypt(row.valueEncrypted);
      if (plain != null && plain !== '') {
        credentials[row.key] = plain;
      }
    }

    // Legacy email/apiKey may still live on tenant during migration.
    if (!credentials.apiKey && tenantFallback?.aspApiKey) {
      credentials.apiKey = this.secrets.decrypt(tenantFallback.aspApiKey) ?? '';
    }
    if (!credentials.email && tenantFallback?.email) {
      credentials.email = tenantFallback.email;
    }

    const adapter = this.providerResolver.resolve(providerCode, {
      adapterMode,
    });
    const endpoints = adapter
      .getSetupProfile()
      .resolveEndpoints(connection.environment);

    return {
      connectionId: connection.id,
      tenantId: connection.tenantId,
      legalEntityId: connection.legalEntityId,
      providerCode,
      environment: connection.environment,
      origin: '',
      submitUrl: '',
      loginPath: endpoints?.loginPath ?? '',
      statusPathTemplate: endpoints?.statusPath ?? '',
      retryTddPath: endpoints?.retryTddPath ?? '',
      getTddPath: endpoints?.getTddPath ?? '',
      withdrawTddPath: endpoints?.withdrawTddPath ?? '',
      invalidDocumentsPath: endpoints?.invalidDocumentsPath ?? '',
      invoiceMlsListPath: endpoints?.invoiceMlsListPath ?? '',
      tddMlsListPath: endpoints?.tddMlsListPath ?? '',
      invoiceDeletePath: endpoints?.invoiceDeletePath ?? '',
      invoiceDeleteBulkPath: endpoints?.invoiceDeleteBulkPath ?? '',
      timeoutMs: endpoints?.timeoutMs ?? 30_000,
      credentials,
    };
  }

  async toRuntimeWithApiConfig(
    connection: AspConnectionWithProvider,
    tenantFallback?: Tenant | null,
    options?: {
      apiConfigVersionId?: string | null;
      connectionVersionId?: string | null;
    },
  ): Promise<AspRuntimeCredentials> {
    const runtime = this.toRuntime(connection, tenantFallback);
    runtime.connectionVersionId =
      options?.connectionVersionId ??
      (connection as { activeVersionId?: string | null }).activeVersionId ??
      null;

    const pinnedVersion = options?.apiConfigVersionId
      ? await this.prisma.aspProviderApiConfigVersion.findUnique({
          where: { id: options.apiConfigVersionId },
        })
      : null;

    let apiConfig = await this.prisma.aspProviderApiConfig.findFirst({
      where: {
        aspProviderId: connection.aspProviderId,
        environment: connection.environment,
        isActive: true,
      },
    });

    if (pinnedVersion) {
      const parent = await this.prisma.aspProviderApiConfig.findUnique({
        where: { id: pinnedVersion.apiConfigId },
      });
      if (
        !parent ||
        parent.aspProviderId !== connection.aspProviderId ||
        parent.environment !== connection.environment
      ) {
        throw new BadRequestException(
          `Pinned ASP API config version ${options?.apiConfigVersionId} does not match connection provider/environment.`,
        );
      }
      const snapshot = JSON.parse(pinnedVersion.snapshotJson) as Record<
        string,
        unknown
      >;
      apiConfig = {
        ...parent,
        baseUrl:
          (snapshot.baseUrl as string | null | undefined) ?? parent.baseUrl,
        loginPath:
          (snapshot.loginPath as string | null | undefined) ?? parent.loginPath,
        invoiceSubmitPath:
          (snapshot.invoiceSubmitPath as string | null | undefined) ??
          parent.invoiceSubmitPath,
        statusPath:
          (snapshot.statusPath as string | null | undefined) ??
          parent.statusPath,
        httpMethod: String(snapshot.httpMethod ?? parent.httpMethod),
        statusHttpMethod: String(
          snapshot.statusHttpMethod ?? parent.statusHttpMethod ?? 'GET',
        ),
        authType: String(snapshot.authType ?? parent.authType),
        authConfigJson: snapshot.authConfig
          ? JSON.stringify(snapshot.authConfig)
          : parent.authConfigJson,
        contentType: String(snapshot.contentType ?? parent.contentType),
        statusContentType: String(
          snapshot.statusContentType ??
            parent.statusContentType ??
            'application/json',
        ),
        timeoutMs: Number(snapshot.timeoutMs ?? parent.timeoutMs),
        retryMaxAttempts: Number(
          snapshot.retryMaxAttempts ?? parent.retryMaxAttempts,
        ),
        retryBackoffMs: Number(
          snapshot.retryBackoffMs ?? parent.retryBackoffMs,
        ),
        headerMappingsJson: snapshot.headerMappings
          ? JSON.stringify(snapshot.headerMappings)
          : parent.headerMappingsJson,
        statusHeaderMappingsJson: snapshot.statusHeaderMappings
          ? JSON.stringify(snapshot.statusHeaderMappings)
          : parent.statusHeaderMappingsJson,
        requestMappingJson: snapshot.requestMapping
          ? JSON.stringify(snapshot.requestMapping)
          : parent.requestMappingJson,
        statusRequestMappingJson: snapshot.statusRequestMapping
          ? JSON.stringify(snapshot.statusRequestMapping)
          : parent.statusRequestMappingJson,
        responseMappingJson: snapshot.responseMapping
          ? JSON.stringify(snapshot.responseMapping)
          : parent.responseMappingJson,
        configVersion: pinnedVersion.version,
        activeVersionId: pinnedVersion.id,
      };
    }

    const hubLocal = isHubLocalAdapterCode(runtime.providerCode);

    if (hubLocal) {
      // Hub-local ingest: source → hub only; no external ASP endpoints required.
      runtime.origin = '';
      runtime.submitUrl = '';
      return runtime;
    }

    // Adapter-wise setup: host + paths come from the Nest adapter (env/code).
    // Connection stores only that adapter's tenant secrets (EVATRA: apiKey + email).
    // Legacy seeded apiConfig.baseUrl / credentials.baseUrl remain as fallbacks only.
    const adapter = this.providerResolver.resolve(runtime.providerCode, {
      adapterMode: ADAPTER_MODE.CUSTOM,
    });
    const endpoints = adapter
      .getSetupProfile()
      .resolveEndpoints(connection.environment);
    const adapterBaseUrl = endpoints?.baseUrl?.trim() ?? '';
    const seededBaseUrl = apiConfig?.baseUrl?.trim() ?? '';
    const legacyCredentialBaseUrl = runtime.credentials.baseUrl?.trim() ?? '';
    const baseUrl = adapterBaseUrl || seededBaseUrl || legacyCredentialBaseUrl;
    const invoiceSubmitPath = endpoints?.invoiceSubmitPath?.trim() ?? '';
    const loginPath = endpoints?.loginPath ?? runtime.loginPath;
    const statusPath = endpoints?.statusPath ?? runtime.statusPathTemplate;
    if (endpoints?.timeoutMs) runtime.timeoutMs = endpoints.timeoutMs;
    else if (apiConfig?.timeoutMs) runtime.timeoutMs = apiConfig.timeoutMs;
    runtime.loginPath = loginPath;
    runtime.statusPathTemplate = statusPath;
    if (endpoints) {
      runtime.retryTddPath = endpoints.retryTddPath;
      runtime.getTddPath = endpoints.getTddPath;
      runtime.withdrawTddPath = endpoints.withdrawTddPath;
      runtime.invalidDocumentsPath = endpoints.invalidDocumentsPath;
      runtime.invoiceMlsListPath = endpoints.invoiceMlsListPath;
      runtime.tddMlsListPath = endpoints.tddMlsListPath;
      runtime.invoiceDeletePath = endpoints.invoiceDeletePath;
      runtime.invoiceDeleteBulkPath = endpoints.invoiceDeleteBulkPath;
    }

    if (!baseUrl) {
      throw new BadRequestException(
        `ASP adapter ${runtime.providerCode} has no base URL. Set it on the adapter in backend env ` +
          `(e.g. EVATRA_BASE_URL / EVATRA_SANDBOX_BASE_URL / EVATRA_PRODUCTION_BASE_URL).`,
      );
    }

    const requireHttps =
      connection.environment.toUpperCase() === 'PRODUCTION' ||
      (process.env.NODE_ENV ?? '').toLowerCase() === 'production';

    try {
      const validatedBase = await this.aspUrls.assertSafeUrl(baseUrl, {
        requireHttps,
      });
      runtime.origin = validatedBase.origin;
      const submitUrl = invoiceSubmitPath
        ? new URL(invoiceSubmitPath, validatedBase).toString()
        : validatedBase.toString();
      await this.aspUrls.assertRequestUrl(submitUrl, runtime.origin, {
        requireHttps,
        skipDns: true,
      });
      runtime.submitUrl = submitUrl;
    } catch (error) {
      if (error instanceof BadRequestException) {
        throw error;
      }
      throw new BadRequestException(
        `ASP adapter ${runtime.providerCode} has an invalid baseUrl or submit path.`,
      );
    }

    // Pin a lightweight snapshot for audit — no config-driven mapping engine.
    const adapterMode = ADAPTER_MODE.CUSTOM;
    const configVersion =
      (apiConfig as { configVersion?: number } | null)?.configVersion ?? 1;
    const syntheticApiConfig = {
      id: apiConfig?.id ?? `adapter:${runtime.providerCode}`,
      baseUrl,
      loginPath,
      invoiceSubmitPath,
      statusPath,
      timeoutMs: runtime.timeoutMs,
      authType: 'LOGIN_JWT',
      authConfigJson: null,
      httpMethod: 'POST',
      contentType: 'application/json',
      statusHttpMethod: 'GET',
      statusContentType: 'application/json',
      retryMaxAttempts: 0,
      retryBackoffMs: 1000,
      headerMappingsJson: null,
      statusHeaderMappingsJson: null,
      requestMappingJson: null,
      statusRequestMappingJson: null,
      responseMappingJson: null,
      configVersion,
      activeVersionId:
        pinnedVersion?.id ??
        (apiConfig as { activeVersionId?: string | null } | null)
          ?.activeVersionId ??
        null,
    };
    const mappings = parseAndValidateMappings({
      authType: syntheticApiConfig.authType,
      authConfigJson: syntheticApiConfig.authConfigJson,
      httpMethod: syntheticApiConfig.httpMethod,
      contentType: syntheticApiConfig.contentType,
      statusHttpMethod: syntheticApiConfig.statusHttpMethod,
      statusContentType: syntheticApiConfig.statusContentType,
      retryMaxAttempts: syntheticApiConfig.retryMaxAttempts,
      retryBackoffMs: syntheticApiConfig.retryBackoffMs,
      headerMappingsJson: null,
      statusHeaderMappingsJson: null,
      requestMappingJson: null,
      statusRequestMappingJson: null,
      responseMappingJson: null,
    });
    const snapshot = buildAspConfigSnapshot({
      apiConfig: syntheticApiConfig as never,
      providerCode: runtime.providerCode,
      adapterMode,
      mappings,
    });

    runtime.integrationConfig = {
      apiConfigId: syntheticApiConfig.id,
      apiConfigVersionId: syntheticApiConfig.activeVersionId,
      configVersion,
      adapterMode,
      httpMethod: mappings.httpMethod,
      authType: mappings.authType,
      authConfig: mappings.authConfig,
      contentType: mappings.contentType,
      statusHttpMethod: mappings.statusHttpMethod,
      statusContentType: mappings.statusContentType,
      retryMaxAttempts: mappings.retryMaxAttempts,
      retryBackoffMs: mappings.retryBackoffMs,
      headerMappings: mappings.headerMappings,
      statusHeaderMappings: mappings.statusHeaderMappings,
      requestMapping: mappings.requestMapping,
      statusRequestMapping: mappings.statusRequestMapping,
      responseMapping: mappings.responseMapping,
      snapshot,
    };

    return runtime;
  }

  /**
   * Build runtime from legacy tenant ASP columns when AspConnection is absent.
   * Used only as a temporary compatibility path.
   */
  async legacyTenantRuntime(tenant: Tenant): Promise<AspRuntimeCredentials> {
    const url = tenant.aspBaseUrl?.trim();
    if (!url) {
      throw new BadRequestException(
        `Tenant ${tenant.code} has no aspBaseUrl and no AspConnection.`,
      );
    }
    const validated = await this.aspUrls.assertSafeUrl(url, {
      requireHttps: true,
    });
    const origin = validated.origin;
    const apiKey = this.secrets.decrypt(tenant.aspApiKey)?.trim() ?? '';
    const email = tenant.email?.trim() ?? '';
    const providerCode =
      tenant.aspProvider?.toUpperCase() === 'FAKE'
        ? 'EVATRA'
        : tenant.aspProvider?.toUpperCase() || 'EVATRA';

    return {
      connectionId: `legacy:${tenant.id}`,
      tenantId: tenant.id,
      legalEntityId: '',
      providerCode: providerCode === 'GENERIC' ? 'EVATRA' : providerCode,
      environment: 'PRODUCTION',
      origin,
      submitUrl: url,
      loginPath: EVATRA_PATHS.login,
      statusPathTemplate: EVATRA_PATHS.status,
      retryTddPath: EVATRA_PATHS.retryTdd,
      getTddPath: EVATRA_PATHS.getTdd,
      withdrawTddPath: EVATRA_PATHS.withdrawTdd,
      invalidDocumentsPath: EVATRA_PATHS.invalidDocuments,
      invoiceMlsListPath: EVATRA_PATHS.invoiceMlsList,
      tddMlsListPath: EVATRA_PATHS.tddMlsList,
      invoiceDeletePath: EVATRA_PATHS.invoiceDelete,
      invoiceDeleteBulkPath: EVATRA_PATHS.invoiceDeleteBulk,
      timeoutMs: 30_000,
      credentials: { apiKey, email },
    };
  }
}
