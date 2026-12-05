import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { SecretsCryptoService } from '../auth/secrets-crypto.service';
import { AspConnectionResolverService } from '../asp/asp-connection-resolver.service';
import { AspProviderResolverService } from '../asp/asp-provider-resolver.service';
import {
  buildConnectionVersionMeta,
  publicConnectionAudit,
} from '../asp/config-versioning/version-snapshot.helpers';
import { PrismaService } from '../prisma/prisma.service';
import { CreateAspConnectionDto } from './dto/create-asp-connection.dto';
import { UpdateAspConnectionDto } from './dto/update-asp-connection.dto';

@Injectable()
export class AspConnectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly secrets: SecretsCryptoService,
    private readonly connectionResolver: AspConnectionResolverService,
    private readonly providerResolver: AspProviderResolverService,
  ) {}

  async create(tenantId: string, dto: CreateAspConnectionDto) {
    await this.ensureTenant(tenantId);
    const legalEntity = await this.prisma.legalEntity.findFirst({
      where: { id: dto.legalEntityId, tenantId },
    });
    if (!legalEntity) {
      throw new NotFoundException(
        `Legal entity ${dto.legalEntityId} was not found for this tenant.`,
      );
    }

    const provider = await this.prisma.aspProvider.findUnique({
      where: { id: dto.aspProviderId },
    });
    if (!provider) {
      throw new NotFoundException(
        `ASP provider ${dto.aspProviderId} was not found.`,
      );
    }

    await this.ensureOneConnectionPerEnvironment(
      dto.legalEntityId,
      dto.environment,
    );

    const status = dto.status ?? 'INACTIVE';
    if (status === 'ACTIVE') {
      if (
        !this.providerResolver.isRegistered(provider.code, provider.adapterMode)
      ) {
        throw new BadRequestException(
          `Cannot activate connection: provider ${provider.code} has no registered backend adapter.`,
        );
      }
      await this.deactivateOtherActive(
        tenantId,
        dto.legalEntityId,
        dto.environment,
      );
    }

    const actor = 'admin';
    const credentialEntries = dto.credentials
      ? Object.entries(dto.credentials).filter(
          ([, v]) => typeof v === 'string' && v.trim(),
        )
      : [];
    const credentialKeys = credentialEntries.map(([key]) => key);

    const connection = await this.prisma.$transaction(async (tx) => {
      const created = await tx.aspConnection.create({
        data: {
          tenantId,
          legalEntityId: dto.legalEntityId,
          aspProviderId: dto.aspProviderId,
          environment: dto.environment,
          status,
          connectionVersion: 1,
          credentialRevision: credentialKeys.length ? 1 : 1,
          credentials: credentialEntries.length
            ? {
                create: credentialEntries.map(([key, value]) => ({
                  key,
                  valueEncrypted: this.secrets.encrypt(value.trim())!,
                })),
              }
            : undefined,
        },
        include: {
          aspProvider: true,
          legalEntity: true,
          credentials: true,
        },
      });

      const meta = buildConnectionVersionMeta({
        aspProviderId: created.aspProviderId,
        environment: created.environment,
        connectionStatus: created.status,
        credentialKeys,
        credentialRevision: created.credentialRevision,
      });

      const versionRow = await tx.aspConnectionVersion.create({
        data: {
          id: randomUUID(),
          aspConnectionId: created.id,
          version: 1,
          status: 'ACTIVE',
          aspProviderId: created.aspProviderId,
          environment: created.environment,
          connectionStatus: created.status,
          credentialKeysJson: meta.credentialKeysJson,
          credentialRevision: created.credentialRevision,
          metaJson: meta.metaJson,
          createdBy: actor,
          activatedAt: new Date(),
        },
      });

      const withVersion = await tx.aspConnection.update({
        where: { id: created.id },
        data: { activeVersionId: versionRow.id },
        include: {
          aspProvider: true,
          legalEntity: true,
          credentials: true,
        },
      });

      await tx.aspConnectionAudit.create({
        data: {
          id: randomUUID(),
          aspConnectionId: created.id,
          action: 'CONNECTION_CREATED',
          actor,
          beforeJson: null,
          afterJson: JSON.stringify(
            publicConnectionAudit({
              id: withVersion.id,
              aspProviderId: withVersion.aspProviderId,
              environment: withVersion.environment,
              status: withVersion.status,
              connectionVersion: withVersion.connectionVersion,
              credentialRevision: withVersion.credentialRevision,
              credentialKeys,
            }),
          ),
        },
      });

      return withVersion;
    });

    return this.maskConnection(connection);
  }

  async findAll(tenantId: string, legalEntityId?: string) {
    await this.ensureTenant(tenantId);
    const rows = await this.prisma.aspConnection.findMany({
      where: {
        tenantId,
        ...(legalEntityId ? { legalEntityId } : {}),
      },
      include: {
        aspProvider: true,
        legalEntity: true,
        credentials: true,
      },
      orderBy: { updatedAt: 'desc' },
    });
    return rows.map((row) => this.maskConnection(row));
  }

  async findOne(tenantId: string, id: string) {
    const connection = await this.prisma.aspConnection.findFirst({
      where: { id, tenantId },
      include: {
        aspProvider: true,
        legalEntity: true,
        credentials: true,
      },
    });
    if (!connection) {
      throw new NotFoundException(
        `ASP connection ${id} was not found for tenant ${tenantId}.`,
      );
    }
    return this.maskConnection(connection);
  }

  async update(tenantId: string, id: string, dto: UpdateAspConnectionDto) {
    const existing = await this.prisma.aspConnection.findFirst({
      where: { id, tenantId },
      include: { aspProvider: true, credentials: true },
    });
    if (!existing) {
      throw new NotFoundException(
        `ASP connection ${id} was not found for tenant ${tenantId}.`,
      );
    }

    const nextEnvironment = dto.environment ?? existing.environment;
    const nextStatus = dto.status ?? existing.status;
    const actor = 'admin';

    if (nextEnvironment !== existing.environment) {
      await this.ensureOneConnectionPerEnvironment(
        existing.legalEntityId,
        nextEnvironment,
        id,
      );
    }

    if (nextStatus === 'ACTIVE') {
      if (
        !this.providerResolver.isRegistered(
          existing.aspProvider.code,
          existing.aspProvider.adapterMode,
        )
      ) {
        throw new BadRequestException(
          `Cannot activate connection: provider ${existing.aspProvider.code} has no registered backend adapter.`,
        );
      }
      await this.deactivateOtherActive(
        tenantId,
        existing.legalEntityId,
        nextEnvironment,
        id,
      );
    }

    const credentialUpdates = dto.credentials
      ? Object.entries(dto.credentials).filter(
          ([, value]) => typeof value === 'string' && value.trim(),
        )
      : [];
    const credentialsChanged = credentialUpdates.length > 0;
    const envOrStatusChanged =
      nextEnvironment !== existing.environment ||
      nextStatus !== existing.status;
    const shouldBumpVersion = credentialsChanged || envOrStatusChanged;

    const beforeKeys = existing.credentials.map((c) => c.key);
    const beforeAudit = publicConnectionAudit({
      id: existing.id,
      aspProviderId: existing.aspProviderId,
      environment: existing.environment,
      status: existing.status,
      connectionVersion: existing.connectionVersion,
      credentialRevision: existing.credentialRevision,
      credentialKeys: beforeKeys,
    });

    const updated = await this.prisma.$transaction(async (tx) => {
      if (credentialsChanged) {
        for (const [key, value] of credentialUpdates) {
          const encrypted = this.secrets.encrypt(value.trim())!;
          await tx.aspCredential.upsert({
            where: {
              aspConnectionId_key: { aspConnectionId: id, key },
            },
            create: {
              aspConnectionId: id,
              key,
              valueEncrypted: encrypted,
            },
            update: { valueEncrypted: encrypted },
          });
        }
      }

      const nextCredentialRevision = credentialsChanged
        ? existing.credentialRevision + 1
        : existing.credentialRevision;
      const nextConnectionVersion = shouldBumpVersion
        ? existing.connectionVersion + 1
        : existing.connectionVersion;

      const row = await tx.aspConnection.update({
        where: { id },
        data: {
          ...(dto.environment !== undefined
            ? { environment: dto.environment }
            : {}),
          ...(dto.status !== undefined ? { status: dto.status } : {}),
          ...(shouldBumpVersion
            ? {
                connectionVersion: nextConnectionVersion,
                credentialRevision: nextCredentialRevision,
              }
            : {}),
        },
        include: {
          aspProvider: true,
          legalEntity: true,
          credentials: true,
        },
      });

      if (shouldBumpVersion) {
        await tx.aspConnectionVersion.updateMany({
          where: { aspConnectionId: id, status: 'ACTIVE' },
          data: { status: 'RETIRED', retiredAt: new Date() },
        });

        const keys = row.credentials.map((c) => c.key);
        const meta = buildConnectionVersionMeta({
          aspProviderId: row.aspProviderId,
          environment: row.environment,
          connectionStatus: row.status,
          credentialKeys: keys,
          credentialRevision: row.credentialRevision,
        });

        const versionRow = await tx.aspConnectionVersion.create({
          data: {
            id: randomUUID(),
            aspConnectionId: id,
            version: nextConnectionVersion,
            status: 'ACTIVE',
            aspProviderId: row.aspProviderId,
            environment: row.environment,
            connectionStatus: row.status,
            credentialKeysJson: meta.credentialKeysJson,
            credentialRevision: row.credentialRevision,
            metaJson: meta.metaJson,
            createdBy: actor,
            activatedAt: new Date(),
          },
        });

        await tx.aspConnection.update({
          where: { id },
          data: { activeVersionId: versionRow.id },
        });

        await tx.aspConnectionAudit.create({
          data: {
            id: randomUUID(),
            aspConnectionId: id,
            action: credentialsChanged
              ? 'CONNECTION_CREDENTIALS_UPDATED'
              : 'CONNECTION_UPDATED',
            actor,
            beforeJson: JSON.stringify(beforeAudit),
            afterJson: JSON.stringify(
              publicConnectionAudit({
                id: row.id,
                aspProviderId: row.aspProviderId,
                environment: row.environment,
                status: row.status,
                connectionVersion: nextConnectionVersion,
                credentialRevision: nextCredentialRevision,
                credentialKeys: keys,
              }),
            ),
          },
        });

        return {
          ...row,
          activeVersionId: versionRow.id,
          connectionVersion: nextConnectionVersion,
          credentialRevision: nextCredentialRevision,
        };
      }

      return row;
    });

    return this.maskConnection(updated);
  }

  async remove(tenantId: string, id: string) {
    const existing = await this.prisma.aspConnection.findFirst({
      where: { id, tenantId },
      include: {
        aspProvider: true,
        credentials: true,
        versions: { select: { id: true } },
      },
    });
    if (!existing) {
      throw new NotFoundException(
        `ASP connection ${id} was not found for tenant ${tenantId}.`,
      );
    }

    const versionIds = existing.versions.map((v) => v.id);
    const [invoiceRefs, submissionRefs] = await Promise.all([
      this.prisma.invoice.count({
        where: {
          OR: [
            { aspConnectionId: id },
            ...(versionIds.length
              ? [{ aspConnectionVersionId: { in: versionIds } }]
              : []),
          ],
        },
      }),
      versionIds.length
        ? this.prisma.invoiceSubmission.count({
            where: { aspConnectionVersionId: { in: versionIds } },
          })
        : Promise.resolve(0),
    ]);

    if (invoiceRefs > 0 || submissionRefs > 0) {
      throw new ConflictException(
        'Cannot delete this ASP connection because invoices or submissions still reference it. Set it Inactive instead, or keep it for history.',
      );
    }

    const before = publicConnectionAudit({
      id: existing.id,
      aspProviderId: existing.aspProviderId,
      environment: existing.environment,
      status: existing.status,
      connectionVersion: existing.connectionVersion,
      credentialRevision: existing.credentialRevision,
      credentialKeys: existing.credentials.map((c) => c.key),
    });

    await this.prisma.$transaction(async (tx) => {
      await tx.adminAuditLog.create({
        data: {
          id: randomUUID(),
          category: 'ASP_CONNECTION',
          action: 'CONNECTION_DELETED',
          actor: 'admin',
          targetType: 'AspConnection',
          targetId: id,
          summary: `Deleted ${existing.environment} connection for legal entity ${existing.legalEntityId}`,
          beforeJson: JSON.stringify(before),
          afterJson: null,
        },
      });

      await tx.aspCredential.deleteMany({ where: { aspConnectionId: id } });
      await tx.aspConnectionAudit.deleteMany({
        where: { aspConnectionId: id },
      });
      await tx.aspConnectionVersion.deleteMany({
        where: { aspConnectionId: id },
      });
      await tx.aspConnection.delete({ where: { id } });
    });

    return { ok: true, id };
  }

  async testConnection(tenantId: string, id: string) {
    const connection = await this.prisma.aspConnection.findFirst({
      where: { id, tenantId },
      include: {
        aspProvider: true,
        credentials: true,
        legalEntity: true,
      },
    });
    if (!connection) {
      throw new NotFoundException(
        `ASP connection ${id} was not found for tenant ${tenantId}.`,
      );
    }

    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
    });
    const runtime = await this.connectionResolver.toRuntimeWithApiConfig(
      connection,
      tenant,
    );
    const adapter = this.providerResolver.resolve(runtime.providerCode, {
      adapterMode:
        (connection.aspProvider as { adapterMode?: string }).adapterMode ??
        runtime.integrationConfig?.adapterMode,
    });
    if (!adapter.testConnection) {
      throw new BadRequestException(
        `Provider ${runtime.providerCode} does not support connection tests.`,
      );
    }

    const result = await adapter.testConnection(runtime);
    await this.prisma.aspConnection.update({
      where: { id },
      data: {
        lastTestAt: new Date(),
        lastTestStatus: result.ok ? 'OK' : 'FAILED',
      },
    });

    return {
      ok: result.ok,
      message: result.message,
      testedAt: new Date().toISOString(),
    };
  }

  /**
   * Business rule: each legal entity may have at most one SANDBOX and one
   * PRODUCTION connection (active or inactive).
   */
  private async ensureOneConnectionPerEnvironment(
    legalEntityId: string,
    environment: string,
    exceptId?: string,
  ) {
    const existing = await this.prisma.aspConnection.findFirst({
      where: {
        legalEntityId,
        environment,
        ...(exceptId ? { NOT: { id: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException(
        `This legal entity already has a ${environment} ASP connection. Only one SANDBOX and one PRODUCTION connection are allowed.`,
      );
    }
  }

  private async deactivateOtherActive(
    tenantId: string,
    legalEntityId: string,
    environment: string,
    exceptId?: string,
  ) {
    await this.prisma.aspConnection.updateMany({
      where: {
        tenantId,
        legalEntityId,
        environment,
        status: 'ACTIVE',
        ...(exceptId ? { NOT: { id: exceptId } } : {}),
      },
      data: { status: 'INACTIVE' },
    });
  }

  private async ensureTenant(tenantId: string) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
    });
    if (!tenant) {
      throw new NotFoundException(`Tenant ${tenantId} was not found.`);
    }
    return tenant;
  }

  private maskConnection<
    T extends {
      credentials?: Array<{ key: string; valueEncrypted: string }>;
      aspProvider?: { code: string; adapterMode?: string | null };
      connectionVersion?: number;
      credentialRevision?: number;
      activeVersionId?: string | null;
    },
  >(connection: T) {
    const { credentials, ...rest } = connection;
    return {
      ...rest,
      adapterRegistered: connection.aspProvider
        ? this.providerResolver.isRegistered(
            connection.aspProvider.code,
            connection.aspProvider.adapterMode,
          )
        : false,
      credentialKeys: (credentials ?? []).map((c) => c.key),
      connectionVersion: connection.connectionVersion ?? 1,
      credentialRevision: connection.credentialRevision ?? 1,
      activeVersionId: connection.activeVersionId ?? null,
    };
  }
}
