import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AspUrlValidator } from '../asp/asp-url.validator';
import { validateMappingPayloads } from '../asp/api-config/mapping.validator';
import { buildApiConfigVersionSnapshot } from '../asp/config-versioning/version-snapshot.helpers';
import { PrismaService } from '../prisma/prisma.service';
import { UpsertAspApiConfigDto } from './dto/upsert-asp-api-config.dto';

const VERSIONED_FIELDS = [
  'baseUrl',
  'loginPath',
  'invoiceSubmitPath',
  'statusPath',
  'httpMethod',
  'statusHttpMethod',
  'authType',
  'authConfigJson',
  'contentType',
  'statusContentType',
  'timeoutMs',
  'retryMaxAttempts',
  'retryBackoffMs',
  'headerMappingsJson',
  'statusHeaderMappingsJson',
  'requestMappingJson',
  'statusRequestMappingJson',
  'responseMappingJson',
  'isActive',
] as const;

@Injectable()
export class AspApiConfigsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly aspUrls: AspUrlValidator,
  ) {}

  async listForProvider(aspProviderId: string) {
    await this.ensureProvider(aspProviderId);
    return this.prisma.aspProviderApiConfig.findMany({
      where: { aspProviderId },
      orderBy: { environment: 'asc' },
    });
  }

  async upsert(aspProviderId: string, dto: UpsertAspApiConfigDto) {
    await this.ensureProvider(aspProviderId);

    if (dto.baseUrl?.trim()) {
      const requireHttps =
        dto.environment === 'PRODUCTION' ||
        (process.env.NODE_ENV ?? '').toLowerCase() === 'production';
      await this.aspUrls.assertSafeUrl(dto.baseUrl.trim(), { requireHttps });
    }

    const existing = await this.prisma.aspProviderApiConfig.findUnique({
      where: {
        aspProviderId_environment: {
          aspProviderId,
          environment: dto.environment,
        },
      },
    });

    const data = {
      baseUrl: dto.baseUrl !== undefined ? dto.baseUrl : existing?.baseUrl,
      loginPath:
        dto.loginPath !== undefined ? dto.loginPath : existing?.loginPath,
      invoiceSubmitPath:
        dto.invoiceSubmitPath !== undefined
          ? dto.invoiceSubmitPath
          : existing?.invoiceSubmitPath,
      statusPath:
        dto.statusPath !== undefined ? dto.statusPath : existing?.statusPath,
      httpMethod: dto.httpMethod ?? existing?.httpMethod ?? 'POST',
      statusHttpMethod:
        dto.statusHttpMethod ?? existing?.statusHttpMethod ?? 'GET',
      authType: dto.authType ?? existing?.authType ?? 'NONE',
      authConfigJson:
        dto.authConfigJson !== undefined
          ? dto.authConfigJson
          : (existing?.authConfigJson ?? null),
      contentType:
        dto.contentType ?? existing?.contentType ?? 'application/json',
      statusContentType:
        dto.statusContentType ??
        existing?.statusContentType ??
        'application/json',
      timeoutMs: dto.timeoutMs ?? existing?.timeoutMs ?? 30_000,
      retryMaxAttempts: dto.retryMaxAttempts ?? existing?.retryMaxAttempts ?? 0,
      retryBackoffMs: dto.retryBackoffMs ?? existing?.retryBackoffMs ?? 1000,
      headerMappingsJson:
        dto.headerMappingsJson !== undefined
          ? dto.headerMappingsJson
          : (existing?.headerMappingsJson ?? null),
      statusHeaderMappingsJson:
        dto.statusHeaderMappingsJson !== undefined
          ? dto.statusHeaderMappingsJson
          : (existing?.statusHeaderMappingsJson ?? null),
      requestMappingJson:
        dto.requestMappingJson !== undefined
          ? dto.requestMappingJson
          : (existing?.requestMappingJson ?? null),
      statusRequestMappingJson:
        dto.statusRequestMappingJson !== undefined
          ? dto.statusRequestMappingJson
          : (existing?.statusRequestMappingJson ?? null),
      responseMappingJson:
        dto.responseMappingJson !== undefined
          ? dto.responseMappingJson
          : (existing?.responseMappingJson ?? null),
      isActive: dto.isActive ?? existing?.isActive ?? true,
    };

    // Validate merged config (rejects executable payloads / bad ops).
    validateMappingPayloads({
      authType: data.authType,
      authConfigJson: data.authConfigJson ?? undefined,
      httpMethod: data.httpMethod,
      contentType: data.contentType,
      statusHttpMethod: data.statusHttpMethod,
      statusContentType: data.statusContentType,
      retryMaxAttempts: data.retryMaxAttempts,
      retryBackoffMs: data.retryBackoffMs,
      headerMappingsJson: data.headerMappingsJson ?? undefined,
      statusHeaderMappingsJson: data.statusHeaderMappingsJson ?? undefined,
      requestMappingJson: data.requestMappingJson ?? undefined,
      statusRequestMappingJson: data.statusRequestMappingJson ?? undefined,
      responseMappingJson: data.responseMappingJson ?? undefined,
    });

    let nextVersion = existing?.configVersion ?? 1;
    if (existing && this.hasVersionedChange(existing, data)) {
      nextVersion = (existing.configVersion ?? 1) + 1;
    }

    const actor = (dto.actor?.trim() || 'admin').slice(0, 200);
    const provider = await this.ensureProvider(aspProviderId);
    const versionChanged = !existing || nextVersion !== existing.configVersion;

    const saved = existing
      ? await this.prisma.aspProviderApiConfig.update({
          where: { id: existing.id },
          data: { ...data, configVersion: nextVersion },
        })
      : await this.prisma.aspProviderApiConfig.create({
          data: {
            aspProviderId,
            environment: dto.environment,
            ...data,
            configVersion: 1,
          },
        });

    let activeVersionId = saved.activeVersionId;
    if (versionChanged) {
      const versionRow = await this.activateNewApiConfigVersion({
        apiConfig: saved,
        providerCode: provider.code,
        adapterMode: provider.adapterMode,
        actor,
        retirePrevious: Boolean(existing),
      });
      activeVersionId = versionRow.id;
    }

    await this.prisma.aspProviderConfigAudit.create({
      data: {
        id: randomUUID(),
        aspProviderId,
        apiConfigId: saved.id,
        action: existing ? 'API_CONFIG_UPDATED' : 'API_CONFIG_CREATED',
        actor,
        beforeJson: existing
          ? JSON.stringify(this.publicConfig(existing))
          : null,
        afterJson: JSON.stringify({
          ...this.publicConfig(saved),
          activeVersionId,
        }),
      },
    });

    return { ...saved, activeVersionId };
  }

  private async activateNewApiConfigVersion(params: {
    apiConfig: {
      id: string;
      configVersion: number;
      authType: string;
      authConfigJson: string | null;
      httpMethod: string;
      statusHttpMethod: string;
      contentType: string;
      statusContentType: string;
      retryMaxAttempts: number;
      retryBackoffMs: number;
      headerMappingsJson: string | null;
      statusHeaderMappingsJson: string | null;
      requestMappingJson: string | null;
      statusRequestMappingJson: string | null;
      responseMappingJson: string | null;
      baseUrl: string | null;
      loginPath: string | null;
      invoiceSubmitPath: string | null;
      statusPath: string | null;
      timeoutMs: number;
      environment: string;
      isActive: boolean;
    };
    providerCode: string;
    adapterMode: string;
    actor: string;
    retirePrevious: boolean;
  }) {
    if (params.retirePrevious) {
      await this.prisma.aspProviderApiConfigVersion.updateMany({
        where: { apiConfigId: params.apiConfig.id, status: 'ACTIVE' },
        data: { status: 'RETIRED', retiredAt: new Date() },
      });
    }

    const snapshot = buildApiConfigVersionSnapshot({
      apiConfig: params.apiConfig as never,
      providerCode: params.providerCode,
      adapterMode: params.adapterMode,
    });

    const versionRow = await this.prisma.aspProviderApiConfigVersion.create({
      data: {
        id: randomUUID(),
        apiConfigId: params.apiConfig.id,
        version: params.apiConfig.configVersion,
        status: 'ACTIVE',
        snapshotJson: JSON.stringify(snapshot),
        createdBy: params.actor,
        activatedAt: new Date(),
      },
    });

    await this.prisma.aspProviderApiConfig.update({
      where: { id: params.apiConfig.id },
      data: { activeVersionId: versionRow.id },
    });

    return versionRow;
  }

  private hasVersionedChange(
    existing: Record<string, unknown>,
    next: Record<string, unknown>,
  ): boolean {
    for (const key of VERSIONED_FIELDS) {
      const a = existing[key] ?? null;
      const b = next[key] ?? null;
      if (String(a ?? '') !== String(b ?? '')) return true;
    }
    return false;
  }

  private publicConfig(row: Record<string, unknown>) {
    const {
      id,
      aspProviderId,
      environment,
      baseUrl,
      loginPath,
      invoiceSubmitPath,
      statusPath,
      httpMethod,
      statusHttpMethod,
      authType,
      authConfigJson,
      contentType,
      statusContentType,
      timeoutMs,
      retryMaxAttempts,
      retryBackoffMs,
      headerMappingsJson,
      statusHeaderMappingsJson,
      requestMappingJson,
      statusRequestMappingJson,
      responseMappingJson,
      configVersion,
      isActive,
    } = row;
    return {
      id,
      aspProviderId,
      environment,
      baseUrl,
      loginPath,
      invoiceSubmitPath,
      statusPath,
      httpMethod,
      statusHttpMethod,
      authType,
      authConfigJson,
      contentType,
      statusContentType,
      timeoutMs,
      retryMaxAttempts,
      retryBackoffMs,
      headerMappingsJson,
      statusHeaderMappingsJson,
      requestMappingJson,
      statusRequestMappingJson,
      responseMappingJson,
      configVersion,
      isActive,
    };
  }

  private async ensureProvider(id: string) {
    const provider = await this.prisma.aspProvider.findUnique({
      where: { id },
    });
    if (!provider) {
      throw new NotFoundException(`ASP provider ${id} was not found.`);
    }
    return provider;
  }
}
