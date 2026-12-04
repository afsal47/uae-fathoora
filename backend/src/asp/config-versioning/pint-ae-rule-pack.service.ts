import { Injectable, NotFoundException } from '@nestjs/common';
import { PintAeRulePack } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  BILLING_CUSTOMIZATION_ID,
  BILLING_PROFILE_ID,
  SELFBILLING_CUSTOMIZATION_ID,
  SELFBILLING_PROFILE_ID,
  getPeppolProfileIds,
  isSelfBilledDocument,
} from '../../invoices/document-type.constants';

@Injectable()
export class PintAeRulePackService {
  constructor(private readonly prisma: PrismaService) {}

  async getActive(): Promise<PintAeRulePack> {
    const active = await this.prisma.pintAeRulePack.findFirst({
      where: { isActive: true },
      orderBy: { activatedAt: 'desc' },
    });
    if (active) {
      return active;
    }

    // Safety net if seed missing — return synthetic defaults matching current builders.
    const fallback = await this.prisma.pintAeRulePack.findFirst({
      where: { release: '1.0.5' },
    });
    if (fallback) {
      return fallback;
    }

    throw new NotFoundException(
      'No active PINT-AE rule pack is configured. Seed pint_ae_rule_packs (e.g. 1.0.5).',
    );
  }

  resolveProfileIds(
    documentType: string,
    pack?: PintAeRulePack | null,
  ): { customizationId: string; profileId: string } {
    if (!pack) {
      return getPeppolProfileIds(documentType);
    }
    if (isSelfBilledDocument(documentType)) {
      return {
        customizationId:
          pack.customizationSelfBilling || SELFBILLING_CUSTOMIZATION_ID,
        profileId: pack.profileSelfBilling || SELFBILLING_PROFILE_ID,
      };
    }
    return {
      customizationId: pack.customizationBilling || BILLING_CUSTOMIZATION_ID,
      profileId: pack.profileBilling || BILLING_PROFILE_ID,
    };
  }

  async list() {
    return this.prisma.pintAeRulePack.findMany({
      orderBy: { release: 'desc' },
    });
  }

  async activate(release: string, actor = 'admin') {
    const pack = await this.prisma.pintAeRulePack.findUnique({
      where: { release },
    });
    if (!pack) {
      throw new NotFoundException(
        `PINT-AE rule pack ${release} was not found.`,
      );
    }

    await this.prisma.$transaction([
      this.prisma.pintAeRulePack.updateMany({
        where: { isActive: true },
        data: { isActive: false },
      }),
      this.prisma.pintAeRulePack.update({
        where: { id: pack.id },
        data: { isActive: true, activatedAt: new Date() },
      }),
    ]);

    return {
      activated: pack.release,
      actor,
      activatedAt: new Date().toISOString(),
    };
  }
}
