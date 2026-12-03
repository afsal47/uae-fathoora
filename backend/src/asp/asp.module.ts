import { Module } from '@nestjs/common';
import { AspConnectionResolverService } from './asp-connection-resolver.service';
import { AspProviderResolverService } from './asp-provider-resolver.service';
import { AspUrlValidator } from './asp-url.validator';
import { PintAeRulePackService } from './config-versioning/pint-ae-rule-pack.service';
import { SubmissionPinService } from './config-versioning/submission-pin.service';
import { EvatraAspController } from './providers/evatra/evatra-asp.controller';
import { EvatraAspService } from './providers/evatra/evatra-asp.service';
import { EvatraAuthService } from './providers/evatra/evatra-auth.service';
import { EvatraRequestMapper } from './providers/evatra/evatra-request.mapper';
import { EvatraResponseMapper } from './providers/evatra/evatra-response.mapper';
import { EvatraStatusMapper } from './providers/evatra/evatra-status.mapper';
import { EvatraAdapter } from './providers/evatra/evatra.adapter';
import { HubIngestAdapter } from './providers/hub-ingest/hub-ingest.adapter';

@Module({
  controllers: [EvatraAspController],
  providers: [
    AspUrlValidator,
    EvatraAuthService,
    EvatraRequestMapper,
    EvatraResponseMapper,
    EvatraStatusMapper,
    EvatraAdapter,
    EvatraAspService,
    HubIngestAdapter,
    AspProviderResolverService,
    AspConnectionResolverService,
    PintAeRulePackService,
    SubmissionPinService,
  ],
  exports: [
    AspUrlValidator,
    AspProviderResolverService,
    AspConnectionResolverService,
    EvatraAdapter,
    EvatraAspService,
    HubIngestAdapter,
    PintAeRulePackService,
    SubmissionPinService,
  ],
})
export class AspModule {}
