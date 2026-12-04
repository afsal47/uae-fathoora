import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { ADAPTER_MODE } from '../asp/asp.types';
import { AspProviderResolverService } from '../asp/asp-provider-resolver.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateAspProviderDto } from './dto/create-asp-provider.dto';
import { UpdateAspProviderDto } from './dto/update-asp-provider.dto';

@Injectable()
export class AspProvidersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly resolver: AspProviderResolverService,
  ) {}

  /**
   * Registered Nest custom adapters + whether each already has an AspProvider row.
   */
  async listAdapters() {
    const catalog = this.resolver.listCustomAdapterCatalog();
    const existing = await this.prisma.aspProvider.findMany({
      select: { id: true, code: true, status: true, name: true },
    });
    const byCode = new Map(
      existing.map((row) => [row.code.toUpperCase(), row] as const),
    );

    return catalog.map((adapter) => {
      const provider = byCode.get(adapter.code);
      return {
        ...adapter,
        alreadyConfigured: Boolean(provider),
        providerId: provider?.id ?? null,
        providerStatus: provider?.status ?? null,
        providerName: provider?.name ?? null,
      };
    });
  }

  async create(dto: CreateAspProviderDto) {
    const code = dto.code.trim().toUpperCase();
    // Admin setup is custom Nest adapters only (EVATRA, HUB_INGEST, …).
    const adapterMode = ADAPTER_MODE.CUSTOM;
    if (
      (dto.adapterMode ?? ADAPTER_MODE.CUSTOM).toUpperCase() !==
      ADAPTER_MODE.CUSTOM
    ) {
      throw new BadRequestException(
        'Only CUSTOM adapters can be set up here. Use a registered Nest adapter code.',
      );
    }
    this.assertCustomAdapterSetup(code);

    try {
      const provider = await this.prisma.aspProvider.create({
        data: {
          code,
          name: dto.name.trim(),
          status: dto.status ?? 'INACTIVE',
          adapterMode,
        },
        include: { apiConfigs: true },
      });
      await this.prisma.aspProviderConfigAudit.create({
        data: {
          id: randomUUID(),
          aspProviderId: provider.id,
          action: 'PROVIDER_CREATED',
          actor: 'admin',
          beforeJson: null,
          afterJson: JSON.stringify({
            code: provider.code,
            name: provider.name,
            status: provider.status,
            adapterMode: provider.adapterMode,
          }),
        },
      });
      return this.withReadiness(provider);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          `ASP provider code ${dto.code.toUpperCase()} already exists.`,
        );
      }
      throw error;
    }
  }

  async findAll() {
    const rows = await this.prisma.aspProvider.findMany({
      include: { apiConfigs: true, _count: { select: { connections: true } } },
      orderBy: { code: 'asc' },
    });
    return rows.map((row) => this.withReadiness(row));
  }

  async findOne(id: string) {
    const provider = await this.prisma.aspProvider.findUnique({
      where: { id },
      include: {
        apiConfigs: true,
        _count: { select: { connections: true } },
      },
    });
    if (!provider) {
      throw new NotFoundException(`ASP provider ${id} was not found.`);
    }
    return this.withReadiness(provider);
  }

  async update(id: string, dto: UpdateAspProviderDto) {
    const current = await this.findOne(id);
    // Provider code is immutable after create (bound to Nest adapter registry).
    if (
      dto.code &&
      dto.code.trim().toUpperCase() !== current.code.toUpperCase()
    ) {
      throw new BadRequestException(
        'Adapter code cannot be changed after setup. Create a different adapter instead.',
      );
    }
    this.assertCustomAdapterSetup(current.code);
    if (
      dto.adapterMode &&
      dto.adapterMode.toUpperCase() !== ADAPTER_MODE.CUSTOM
    ) {
      throw new BadRequestException(
        `Provider ${current.code} must remain adapterMode=CUSTOM.`,
      );
    }

    const provider = await this.prisma.aspProvider.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        status: dto.status,
        adapterMode: ADAPTER_MODE.CUSTOM,
      },
      include: { apiConfigs: true, _count: { select: { connections: true } } },
    });

    await this.prisma.aspProviderConfigAudit.create({
      data: {
        id: randomUUID(),
        aspProviderId: provider.id,
        action: 'PROVIDER_UPDATED',
        actor: 'admin',
        beforeJson: JSON.stringify({
          code: current.code,
          name: current.name,
          status: current.status,
          adapterMode: current.adapterMode,
        }),
        afterJson: JSON.stringify({
          code: provider.code,
          name: provider.name,
          status: provider.status,
          adapterMode: provider.adapterMode,
        }),
      },
    });

    return this.withReadiness(provider);
  }

  private assertCustomAdapterSetup(code: string) {
    if (!this.resolver.isCustomAdapter(code)) {
      throw new BadRequestException(
        `No registered custom Nest adapter for "${code}". ` +
          `Available: ${this.resolver.listRegisteredCodes().join(', ')}.`,
      );
    }
  }

  private withReadiness<
    T extends { code: string; status: string; adapterMode?: string },
  >(provider: T) {
    const adapterMode = ADAPTER_MODE.CUSTOM;
    const adapterRegistered = this.resolver.isRegistered(provider.code);
    const isScaffold = this.resolver.isHubLocalAdapter(provider.code);

    return {
      ...provider,
      adapterMode,
      adapterRegistered,
      integrationReady: provider.status === 'ACTIVE' && adapterRegistered,
      integrationImplementationStatus: !adapterRegistered
        ? 'NOT_IMPLEMENTED'
        : isScaffold
          ? 'SCAFFOLD'
          : 'IMPLEMENTED',
    };
  }
}
