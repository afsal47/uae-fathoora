import { SubmissionPinService } from './submission-pin.service';

describe('SubmissionPinService', () => {
  const rulePacks = {
    getActive: jest.fn(),
    resolveProfileIds: jest.fn(),
  };

  const prisma = {
    aspConnection: { findUnique: jest.fn() },
    aspConnectionVersion: { findFirst: jest.fn() },
    aspProviderApiConfig: { findFirst: jest.fn() },
    aspProviderApiConfigVersion: { findFirst: jest.fn() },
    pintAeRulePack: { findUnique: jest.fn() },
  };

  const service = new SubmissionPinService(prisma as never, rulePacks as never);

  beforeEach(() => {
    jest.clearAllMocks();
    rulePacks.getActive.mockResolvedValue({
      id: 'pint-ae-1-0-5',
      release: '1.0.5',
    });
    rulePacks.resolveProfileIds.mockReturnValue({
      customizationId: 'urn:peppol:pint:billing-1@ae-1',
      profileId: 'urn:peppol:bis:billing',
    });
  });

  it('keeps existing pins so Admin config v2 does not rewrite INV-1001', async () => {
    const pins = await service.resolvePinsForEnqueue({
      aspConnectionId: 'conn-1',
      documentType: 'TAX_INVOICE',
      existing: {
        aspApiConfigVersionId: 'cfgver-v1',
        aspConnectionVersionId: 'connver-v1',
        pintRulePackId: 'pint-ae-1-0-5',
        pintAeRelease: '1.0.5',
        customizationId: 'urn:peppol:pint:billing-1@ae-1',
        profileId: 'urn:peppol:bis:billing',
        aspApiConfigId: 'cfg-1',
        aspConfigVersion: 1,
      },
    });

    expect(pins.aspApiConfigVersionId).toBe('cfgver-v1');
    expect(pins.aspConnectionVersionId).toBe('connver-v1');
    expect(pins.aspConfigVersion).toBe(1);
    expect(prisma.aspConnection.findUnique).not.toHaveBeenCalled();
  });

  it('resolves active versions for a new invoice (INV-1002)', async () => {
    prisma.aspConnection.findUnique.mockResolvedValue({
      id: 'conn-1',
      aspProviderId: 'prov-1',
      environment: 'SANDBOX',
      activeVersionId: 'connver-v2',
      aspProvider: { code: 'EVATRA' },
    });
    prisma.aspProviderApiConfig.findFirst.mockResolvedValue({
      id: 'cfg-1',
      configVersion: 2,
      activeVersionId: 'cfgver-v2',
    });

    const pins = await service.resolvePinsForEnqueue({
      aspConnectionId: 'conn-1',
      documentType: 'TAX_INVOICE',
    });

    expect(pins.aspApiConfigVersionId).toBe('cfgver-v2');
    expect(pins.aspConnectionVersionId).toBe('connver-v2');
    expect(pins.aspConfigVersion).toBe(2);
    expect(pins.pintRulePackId).toBe('pint-ae-1-0-5');
    expect(pins.pintAeRelease).toBe('1.0.5');
  });
});
