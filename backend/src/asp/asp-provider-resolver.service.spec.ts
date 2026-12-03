import { BadRequestException } from '@nestjs/common';
import { AspProviderResolverService } from './asp-provider-resolver.service';
import { EvatraAdapter } from './providers/evatra/evatra.adapter';
import { HubIngestAdapter } from './providers/hub-ingest/hub-ingest.adapter';

describe('AspProviderResolverService', () => {
  const evatra = { provider: 'EVATRA' } as EvatraAdapter;
  const hubIngest = { provider: 'HUB_INGEST' } as HubIngestAdapter;
  const resolver = new AspProviderResolverService(evatra, hubIngest);

  it('selects Evatra for EVATRA and legacy GENERIC', () => {
    expect(resolver.resolve('EVATRA')).toBe(evatra);
    expect(resolver.resolve('generic')).toBe(evatra);
  });

  it('selects HUB_INGEST independently', () => {
    expect(resolver.resolve('HUB_INGEST')).toBe(hubIngest);
    expect(resolver.isHubLocalAdapter('HUB_INGEST')).toBe(true);
    expect(resolver.isHubLocalAdapter('EVATRA')).toBe(false);
  });

  it('rejects unregistered providers', () => {
    expect(() => resolver.resolve('UNKNOWN_ASP')).toThrow(BadRequestException);
    expect(resolver.isRegistered('SOME_FUTURE_ASP')).toBe(false);
  });

  it('lists custom adapter catalog without GENERIC alias', () => {
    const catalog = resolver.listCustomAdapterCatalog();
    expect(catalog.map((a) => a.code).sort()).toEqual(['EVATRA', 'HUB_INGEST']);
    expect(catalog.find((a) => a.code === 'HUB_INGEST')?.hubLocal).toBe(true);
    expect(catalog.every((a) => a.adapterMode === 'CUSTOM')).toBe(true);
  });
});
