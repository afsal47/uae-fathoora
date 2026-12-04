import { Injectable, NotFoundException } from '@nestjs/common';
import { SecretsCryptoService } from '../auth/secrets-crypto.service';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AdminCompaniesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly secrets: SecretsCryptoService,
  ) {}

  async getCompanyDetails(tenantId: string) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      include: {
        legalEntities: { orderBy: { createdAt: 'asc' } },
        integrations: {
          include: {
            legalEntity: {
              select: {
                id: true,
                code: true,
                name: true,
                trn: true,
                isActive: true,
              },
            },
          },
          orderBy: { createdAt: 'desc' },
        },
        aspConnections: {
          include: {
            legalEntity: {
              select: { id: true, code: true, name: true },
            },
            aspProvider: {
              select: { id: true, code: true, name: true, status: true },
            },
            credentials: { select: { key: true } },
          },
          orderBy: { createdAt: 'desc' },
        },
        _count: { select: { invoices: true } },
      },
    });

    if (!tenant) {
      throw new NotFoundException(`Company/tenant ${tenantId} was not found.`);
    }

    const statusGroups = await this.prisma.invoice.groupBy({
      by: ['status'],
      where: { tenantId },
      _count: { _all: true },
    });

    return {
      id: tenant.id,
      code: tenant.code,
      name: tenant.name,
      trn: tenant.trn,
      email: tenant.email,
      isActive: tenant.isActive,
      invoiceSequence: tenant.invoiceSequence,
      createdAt: tenant.createdAt,
      updatedAt: tenant.updatedAt,
      invoiceCount: tenant._count.invoices,
      invoicesByStatus: statusGroups.map((g) => ({
        status: g.status,
        count: g._count._all,
      })),
      legalEntities: tenant.legalEntities,
      integrations: tenant.integrations.map((i) => ({
        ...i,
        apiKey: this.secrets.mask(i.apiKey, 12) ?? i.apiKey,
        apiSecret: this.secrets.mask(i.apiSecret, 8) ?? '****',
      })),
      aspConnections: tenant.aspConnections.map((c) => ({
        id: c.id,
        legalEntityId: c.legalEntityId,
        legalEntity: c.legalEntity,
        aspProviderId: c.aspProviderId,
        aspProvider: c.aspProvider,
        environment: c.environment,
        status: c.status,
        connectionVersion: c.connectionVersion,
        lastTestAt: c.lastTestAt,
        lastTestStatus: c.lastTestStatus,
        credentialKeys: c.credentials.map((cred) => cred.key),
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
      })),
    };
  }
}
