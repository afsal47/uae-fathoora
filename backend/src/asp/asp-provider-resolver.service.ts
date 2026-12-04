import { BadRequestException, Injectable } from '@nestjs/common';
import {
  ADAPTER_MODE,
  AspProviderAdapter,
  isHubLocalAdapterCode,
} from './asp.types';
import { EvatraAdapter } from './providers/evatra/evatra.adapter';
import { HubIngestAdapter } from './providers/hub-ingest/hub-ingest.adapter';

export type ResolveAdapterOptions = {
  /** AspProvider.adapterMode from DB (CUSTOM only). */
  adapterMode?: string | null;
};

/**
 * Selects a registered NestJS custom adapter by provider code.
 * Never trust provider codes from untrusted invoice request bodies.
 */
@Injectable()
export class AspProviderResolverService {
  private readonly adapters: Map<string, AspProviderAdapter>;

  constructor(
    private readonly evatraAdapter: EvatraAdapter,
    private readonly hubIngestAdapter: HubIngestAdapter,
  ) {
    this.adapters = new Map<string, AspProviderAdapter>([
      ['EVATRA', this.evatraAdapter],
      ['GENERIC', this.evatraAdapter], // legacy label → EVATRA
      ['HUB_INGEST', this.hubIngestAdapter],
    ]);
  }

  resolve(
    providerCode: string,
    _options: ResolveAdapterOptions = {},
  ): AspProviderAdapter {
    const code = (providerCode ?? '').trim().toUpperCase();
    if (!code) {
      throw new BadRequestException('ASP provider code is required.');
    }

    const custom = this.adapters.get(code);
    if (custom) {
      return custom;
    }

    throw new BadRequestException(
      `No registered backend adapter for ASP provider "${code}". ` +
        `Implement a custom Nest adapter and register it, then set up the adapter in Admin. ` +
        `Available: ${this.listRegisteredCodes().join(', ')}.`,
    );
  }

  listRegisteredCodes(): string[] {
    return [...this.adapters.keys()].filter((c) => c !== 'GENERIC');
  }

  /** Catalog of Nest-registered custom adapters for admin setup UI. */
  listCustomAdapterCatalog(): Array<{
    code: string;
    name: string;
    adapterMode: typeof ADAPTER_MODE.CUSTOM;
    hubLocal: boolean;
    authType: string;
    connectionHint: string;
    connectionCredentialFields: Array<{
      name: string;
      label: string;
      inputType: 'text' | 'password' | 'email';
      required?: boolean;
      secret?: boolean;
    }>;
  }> {
    const labels: Record<string, string> = {
      EVATRA: 'EVATRA',
      HUB_INGEST: 'Hub Ingest (in-hub only)',
    };
    return this.listRegisteredCodes().map((code) => {
      const profile = this.resolve(code).getSetupProfile();
      return {
        code,
        name: labels[code] ?? code,
        adapterMode: ADAPTER_MODE.CUSTOM,
        hubLocal: profile.hubLocal,
        authType: profile.authType,
        connectionHint: profile.connectionHint,
        connectionCredentialFields: profile.connectionCredentialFields,
      };
    });
  }

  isRegistered(providerCode: string, _adapterMode?: string | null): boolean {
    return this.adapters.has((providerCode ?? '').trim().toUpperCase());
  }

  isCustomAdapter(providerCode: string): boolean {
    return this.adapters.has((providerCode ?? '').trim().toUpperCase());
  }

  /** True for in-hub test adapters that never call an external ASP baseUrl. */
  isHubLocalAdapter(providerCode: string): boolean {
    return isHubLocalAdapterCode(providerCode);
  }
}
