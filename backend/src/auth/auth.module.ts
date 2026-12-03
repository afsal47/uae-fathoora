import { Global, Module } from '@nestjs/common';
import { AdminAuthController } from './admin-auth.controller';
import { AdminAuthGuard } from './admin-auth.guard';
import { AdminSessionService } from './admin-session.service';
import { ApiKeyGuard } from './api-key.guard';
import { HmacReplayService } from './hmac-replay.service';
import { RateLimitService } from './rate-limit.service';
import { SecretsCryptoService } from './secrets-crypto.service';

@Global()
@Module({
  controllers: [AdminAuthController],
  providers: [
    ApiKeyGuard,
    AdminAuthGuard,
    AdminSessionService,
    SecretsCryptoService,
    RateLimitService,
    HmacReplayService,
  ],
  exports: [
    ApiKeyGuard,
    AdminAuthGuard,
    AdminSessionService,
    SecretsCryptoService,
    RateLimitService,
    HmacReplayService,
  ],
})
export class AuthModule {}
