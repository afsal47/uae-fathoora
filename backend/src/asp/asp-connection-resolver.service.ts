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

const DEFAULT_EVATRA_LOGIN = '/auth/login';
/** Prefer detailed by-tracking poll (needs companyId + trackingId query params). */
const DEFAULT_EVATRA_STATUS = '/invoice/get-document-status-by-tracking';
const DEFAULT_EVATRA_RETRY = '/peppol/tdd/retry-failed';
const DEFAULT_EVATRA_GET_TDD = '/peppol/get-tdd';
const DEFAULT_EVATRA_WITHDRAW_TDD = '/peppol/tdd/withdraw';
const DEFAULT_EVATRA_INVALID_DOCUMENTS = '/peppol/invalid-documents';
const DEFAULT_EVATRA_INVOICE_MLS_LIST = '/peppol/invoice-mls-list';
const DEFAULT_EVATRA_TDD_MLS_LIST = '/peppol/tdd-mls-list';
const DEFAULT_EVATRA_DELETE = '/invoice/erp/{documentId}';
const DEFAULT_EVATRA_DELETE_BULK = '/invoice/erp/delete';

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
   */
  async resolveForLegalEntity(params: {
    tenantId: string;
    legalEntityId: string;
    environment?: string;
    connectionId?: string | null;
  }): Promise<AspConnectionWithProvider> {
    const environment = (params.environment ?? 'PRODUCTION').toUpperCase();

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

    const active = await this.prisma.aspConnection.findMany({
      where: {
        tenantId: params.tenantId,
        legalEntityId: params.legalEntityId,
        environment,
        status: 'ACTIVE',
      },
      include: {
        aspProvider: true,
        credentials: true,
        legalEntity: true,
      },
      orderBy: { updatedAt: 'desc' },
    });

    if (active.length > 1) {
      throw new BadRequestException(
        `Legal entity ${params.legalEntityId} has ${active.length} ACTIVE ASP connections for ${environment}. Keep only one active connection or pass an explicit aspConnectionId.`,
      );
    }

    if (active.length === 1) {
      return active[0];
    }

    // Legacy fallback: tenant.asp* fields when no AspConnection row exists yet.
    throw new BadRequestException(
      `No ACTIVE ASP connection for legal entity ${params.legalEntityId} (${environment}). Configure one in ASP Connection Management.`,
    );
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

    return {
      connectionId: connection.id,
      tenantId: connection.tenantId,
      legalEntityId: connection.legalEntityId,
      providerCode,
      environment: connection.environment,
      origin: '',
      submitUrl: '',
      loginPath: DEFAULT_EVATRA_LOGIN,
      statusPathTemplate: DEFAULT_EVATRA_STATUS,
      retryTddPath: DEFAULT_EVATRA_RETRY,
      getTddPath: DEFAULT_EVATRA_GET_TDD,
      withdrawTddPath: DEFAULT_EVATRA_WITHDRAW_TDD,
      invalidDocumentsPath: DEFAULT_EVATRA_INVALID_DOCUMENTS,
      invoiceMlsListPath: DEFAULT_EVATRA_INVOICE_MLS_LIST,
      tddMlsListPath: DEFAULT_EVATRA_TDD_MLS_LIST,
      invoiceDeletePath: DEFAULT_EVATRA_DELETE,
      invoiceDeleteBulkPath: DEFAULT_EVATRA_DELETE_BULK,
      timeoutMs: 30_000,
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
        baseUrl: (snapshot.baseUrl as string | null | undefined) ?? parent.baseUrl,
        loginPath:
          (snapshot.loginPath as string | null | undefined) ?? parent.loginPath,
        invoiceSubmitPath:
          (snapshot.invoiceSubmitPath as string | null | undefined) ??
          parent.invoiceSubmitPath,
        statusPath:
          (snapshot.statusPath as string | null | undefined) ?? parent.statusPath,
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
          snapshot.statusContentType ?? parent.statusContentType ?? 'application/json',
        ),
        timeoutMs: Number(snapshot.timeoutMs ?? parent.timeoutMs),
        retryMaxAttempts: Number(
          snapshot.retryMaxAttempts ?? parent.retryMaxAttempts,
        ),
        retryBackoffMs: Number(snapshot.retryBackoffMs ?? parent.retryBackoffMs),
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

    if (!apiConfig) {
      if (hubLocal) {
        // Hub-local ingest: source → hub only; no external ASP endpoints required.
        runtime.origin = '';
        runtime.submitUrl = '';
        return runtime;
      }
      throw new BadRequestException(
        `No active ASP API config for provider ${runtime.providerCode} (${connection.environment}). Configure it under ASP Providers.`,
      );
    }

    if (apiConfig.loginPath) runtime.loginPath = apiConfig.loginPath;
    if (apiConfig.statusPath) runtime.statusPathTemplate = apiConfig.statusPath;
    if (apiConfig.timeoutMs) runtime.timeoutMs = apiConfig.timeoutMs;

    const baseUrl = apiConfig.baseUrl?.trim();
    const invoiceSubmitPath = apiConfig.invoiceSubmitPath?.trim();

    if (!hubLocal) {
      if (!baseUrl || !invoiceSubmitPath) {
        throw new BadRequestException(
          `ASP API config for ${runtime.providerCode} (${connection.environment}) needs baseUrl and invoiceSubmitPath.`,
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
        const submitUrl = new URL(invoiceSubmitPath, validatedBase).toString();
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
          `ASP API config for ${runtime.providerCode} (${connection.environment}) has an invalid baseUrl or invoiceSubmitPath.`,
        );
      }
    } else {
      runtime.origin = '';
      runtime.submitUrl = '';
    }

    const adapterMode = ADAPTER_MODE.CUSTOM;

    const mappings = parseAndValidateMappings({
      authType: (apiConfig as { authType?: string }).authType,
      authConfigJson: (apiConfig as { authConfigJson?: string | null }).authConfigJson,
      httpMethod: (apiConfig as { httpMethod?: string }).httpMethod,
      contentType: (apiConfig as { contentType?: string }).contentType,
      statusHttpMethod: (apiConfig as { statusHttpMethod?: string }).statusHttpMethod,
      statusContentType: (apiConfig as { statusContentType?: string }).statusContentType,
      retryMaxAttempts: (apiConfig as { retryMaxAttempts?: number }).retryMaxAttempts,
      retryBackoffMs: (apiConfig as { retryBackoffMs?: number }).retryBackoffMs,
      headerMappingsJson: (apiConfig as { headerMappingsJson?: string | null })
        .headerMappingsJson,
      statusHeaderMappingsJson: (
        apiConfig as { statusHeaderMappingsJson?: string | null }
      ).statusHeaderMappingsJson,
      requestMappingJson: (apiConfig as { requestMappingJson?: string | null })
        .requestMappingJson,
      statusRequestMappingJson: (
        apiConfig as { statusRequestMappingJson?: string | null }
      ).statusRequestMappingJson,
      responseMappingJson: (apiConfig as { responseMappingJson?: string | null })
        .responseMappingJson,
    });

    const configVersion =
      (apiConfig as { configVersion?: number }).configVersion ?? 1;
    const snapshot = buildAspConfigSnapshot({
      apiConfig: apiConfig as never,
      providerCode: runtime.providerCode,
      adapterMode,
      mappings,
    });

    runtime.integrationConfig = {
      apiConfigId: apiConfig.id,
      apiConfigVersionId:
        pinnedVersion?.id ??
        (apiConfig as { activeVersionId?: string | null }).activeVersionId ??
        null,
      configVersion,
      adapterMode,
      httpMethod: mappings.httpMethod,
      authType: mappings.authType,
      authConfig: mappings.authConfig as Record<string, unknown>,
      contentType: mappings.contentType,
      statusHttpMethod: mappings.statusHttpMethod,
      statusContentType: mappings.statusContentType,
      retryMaxAttempts: mappings.retryMaxAttempts,
      retryBackoffMs: mappings.retryBackoffMs,
      headerMappings: mappings.headerMappings,
      statusHeaderMappings: mappings.statusHeaderMappings,
      requestMapping: mappings.requestMapping as Record<string, unknown>,
      statusRequestMapping: mappings.statusRequestMapping as Record<string, unknown>,
      responseMapping: mappings.responseMapping as Record<string, unknown>,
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
        : (tenant.aspProvider?.toUpperCase() || 'EVATRA');

    return {
      connectionId: `legacy:${tenant.id}`,
      tenantId: tenant.id,
      legalEntityId: '',
      providerCode: providerCode === 'GENERIC' ? 'EVATRA' : providerCode,
      environment: 'PRODUCTION',
      origin,
      submitUrl: url,
      loginPath: DEFAULT_EVATRA_LOGIN,
      statusPathTemplate: DEFAULT_EVATRA_STATUS,
      retryTddPath: DEFAULT_EVATRA_RETRY,
      getTddPath: DEFAULT_EVATRA_GET_TDD,
      withdrawTddPath: DEFAULT_EVATRA_WITHDRAW_TDD,
      invalidDocumentsPath: DEFAULT_EVATRA_INVALID_DOCUMENTS,
      invoiceMlsListPath: DEFAULT_EVATRA_INVOICE_MLS_LIST,
      tddMlsListPath: DEFAULT_EVATRA_TDD_MLS_LIST,
      invoiceDeletePath: DEFAULT_EVATRA_DELETE,
      invoiceDeleteBulkPath: DEFAULT_EVATRA_DELETE_BULK,
      timeoutMs: 30_000,
      credentials: { apiKey, email },
    };
  }
}
