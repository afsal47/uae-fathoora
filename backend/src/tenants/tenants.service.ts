import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { SecretsCryptoService } from '../auth/secrets-crypto.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateTenantDto } from './dto/create-tenant.dto';
import { UpdateTenantDto } from './dto/update-tenant.dto';

@Injectable()
export class TenantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly secrets: SecretsCryptoService,
  ) {}

  async create(dto: CreateTenantDto) {
    try {
      const tenant = await this.prisma.$transaction(async (tx) => {
        const created = await tx.tenant.create({
          data: {
            code: dto.code.toUpperCase(),
            name: dto.name,
            trn: dto.trn,
            email: dto.email,
            // Deprecated legacy field; ASP routing uses AspConnection.
            aspProvider: '',
            // Omit when empty so Prisma @default applies (not silent JS hardcodes).
            ...(dto.aspInvoiceType?.trim()
              ? { aspInvoiceType: dto.aspInvoiceType.trim() }
              : {}),
            ...(dto.aspBusinessType?.trim()
              ? { aspBusinessType: dto.aspBusinessType.trim() }
              : {}),
            ...(dto.aspInvoiceSource?.trim()
              ? { aspInvoiceSource: dto.aspInvoiceSource.trim() }
              : {}),
            legalEntities: {
              create: {
                code: dto.code.toUpperCase(),
                name: dto.name,
                trn: dto.trn,
                email: dto.email,
                isActive: true,
              },
            },
          },
          include: { integrations: true, legalEntities: true },
        });

        return created;
      });
      return this.maskTenant(tenant);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          `Tenant with code ${dto.code.toUpperCase()} already exists.`,
        );
      }
      throw error;
    }
  }

  async findAll() {
    const tenants = await this.prisma.tenant.findMany({
      include: { integrations: true },
      orderBy: { createdAt: 'desc' },
    });
    return tenants.map((t) => this.maskTenant(t));
  }

  async findOne(id: string) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id },
      include: {
        integrations: true,
        _count: { select: { invoices: true } },
      },
    });

    if (!tenant) {
      throw new NotFoundException(`Tenant ${id} was not found.`);
    }

    return this.maskTenant(tenant);
  }

  async findByCode(code: string) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { code: code.toUpperCase() },
      include: {
        integrations: true,
        _count: { select: { invoices: true } },
      },
    });

    if (!tenant) {
      throw new NotFoundException(`Tenant with code ${code} was not found.`);
    }

    return this.maskTenant(tenant);
  }

  async update(id: string, dto: UpdateTenantDto) {
    await this.findOne(id);

    const tenant = await this.prisma.tenant.update({
      where: { id },
      data: {
        name: dto.name,
        trn: dto.trn,
        email: dto.email,
        isActive: dto.isActive,
        ...(dto.aspInvoiceType !== undefined && dto.aspInvoiceType.trim()
          ? { aspInvoiceType: dto.aspInvoiceType.trim() }
          : {}),
        ...(dto.aspBusinessType !== undefined && dto.aspBusinessType.trim()
          ? { aspBusinessType: dto.aspBusinessType.trim() }
          : {}),
        ...(dto.aspInvoiceSource !== undefined && dto.aspInvoiceSource.trim()
          ? { aspInvoiceSource: dto.aspInvoiceSource.trim() }
          : {}),
      },
      include: { integrations: true },
    });

    return this.maskTenant(tenant);
  }

  private maskTenant<
    T extends {
      aspApiKey?: string | null;
      integrations?: Array<{
        apiKey: string;
        apiSecret: string;
      }>;
    },
  >(tenant: T) {
    return {
      ...tenant,
      aspApiKey: tenant.aspApiKey
        ? this.secrets.mask(tenant.aspApiKey, 6)
        : null,
      integrations: tenant.integrations?.map((i) => ({
        ...i,
        apiKey: this.secrets.mask(i.apiKey, 12) ?? i.apiKey,
        apiSecret: this.secrets.mask(i.apiSecret, 8) ?? '****',
      })),
    };
  }
}
