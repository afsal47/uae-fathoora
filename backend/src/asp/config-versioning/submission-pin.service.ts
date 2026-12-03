import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { PintAeRulePackService } from './pint-ae-rule-pack.service';

export type SubmissionVersionPins = {
  aspApiConfigVersionId: string | null;
  aspConnectionVersionId: string | null;
  pintRulePackId: string | null;
  pintAeRelease: string | null;
  customizationId: string | null;
  profileId: string | null;
  aspApiConfigId: string | null;
  aspConfigVersion: number | null;
};

/**
 * Resolves immutable version pins for enqueue / in-flight jobs.
 * Prefers already-pinned invoice values so requeue keeps a consistent snapshot.
 */
@Injectable()
export class SubmissionPinService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rulePacks: PintAeRulePackService,
  ) {}

  async resolvePinsForEnqueue(params: {
    aspConnectionId: string | null | undefined;
    documentType: string;
    existing?: {
      aspApiConfigVersionId?: string | null;
      aspConnectionVersionId?: string | null;
      pintRulePackId?: string | null;
      pintAeRelease?: string | null;
      customizationId?: string | null;
      profileId?: string | null;
      aspApiConfigId?: string | null;
      aspConfigVersion?: number | null;
    };
  }): Promise<SubmissionVersionPins> {
    const existing = params.existing ?? {};

    let aspConnectionVersionId = existing.aspConnectionVersionId ?? null;
    let aspApiConfigVersionId = existing.aspApiConfigVersionId ?? null;
    let aspApiConfigId = existing.aspApiConfigId ?? null;
    let aspConfigVersion = existing.aspConfigVersion ?? null;

    const needsConnectionLookup =
      Boolean(params.aspConnectionId) &&
      (!aspConnectionVersionId || !aspApiConfigVersionId);

    if (needsConnectionLookup && params.aspConnectionId) {
      const connection = await this.prisma.aspConnection.findUnique({
        where: { id: params.aspConnectionId },
        include: { aspProvider: true },
      });

      if (connection) {
        if (!aspConnectionVersionId) {
          aspConnectionVersionId =
            connection.activeVersionId ??
            (
              await this.prisma.aspConnectionVersion.findFirst({
                where: { aspConnectionId: connection.id, status: 'ACTIVE' },
                orderBy: { version: 'desc' },
              })
            )?.id ??
            null;
        }

        if (!aspApiConfigVersionId) {
          const apiConfig = await this.prisma.aspProviderApiConfig.findFirst({
            where: {
              aspProviderId: connection.aspProviderId,
              environment: connection.environment,
              isActive: true,
            },
          });
          if (apiConfig) {
            aspApiConfigId = apiConfig.id;
            aspConfigVersion = apiConfig.configVersion;
            aspApiConfigVersionId =
              apiConfig.activeVersionId ??
              (
                await this.prisma.aspProviderApiConfigVersion.findFirst({
                  where: { apiConfigId: apiConfig.id, status: 'ACTIVE' },
                  orderBy: { version: 'desc' },
                })
              )?.id ??
              null;
          }
        }
      }
    }

    let pintRulePackId = existing.pintRulePackId ?? null;
    let pintAeRelease = existing.pintAeRelease ?? null;
    let customizationId = existing.customizationId ?? null;
    let profileId = existing.profileId ?? null;

    if (!pintRulePackId) {
      const pack = await this.rulePacks.getActive();
      pintRulePackId = pack.id;
      pintAeRelease = pack.release;
      const ids = this.rulePacks.resolveProfileIds(params.documentType, pack);
      customizationId = ids.customizationId;
      profileId = ids.profileId;
    } else if (!customizationId || !profileId) {
      const pack = await this.prisma.pintAeRulePack.findUnique({
        where: { id: pintRulePackId },
      });
      const ids = this.rulePacks.resolveProfileIds(params.documentType, pack);
      customizationId = customizationId ?? ids.customizationId;
      profileId = profileId ?? ids.profileId;
      pintAeRelease = pintAeRelease ?? pack?.release ?? null;
    }

    return {
      aspApiConfigVersionId,
      aspConnectionVersionId,
      pintRulePackId,
      pintAeRelease,
      customizationId,
      profileId,
      aspApiConfigId,
      aspConfigVersion,
    };
  }
}
